import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChainId } from './config';

/** CoinGecko ids of each network's own coin (the fee coin). */
const COIN_IDS: Record<ChainId, string> = {
  bitcoin: 'bitcoin',
  ethereum: 'ethereum',
  bsc: 'binancecoin',
  cronos: 'crypto-com-chain',
  sui: 'sui',
  solana: 'solana',
};

/** Dollar price of each network's fee coin, in millionths of a dollar. */
export type NativePrices = Partial<Record<ChainId, bigint>>;

const KEY = 'pearl.prices.v2';
const FRESH_MS = 2 * 60_000;
/** Prices older than this aren't used to work out how much Bitcoin to send. */
export const SEND_PRICE_MAX_AGE_MS = 10 * 60_000;
let cache: { at: number; prices: NativePrices } | null = null;
let lastAt: number | null = null;

/** When the prices last returned by fetchNativePrices were fetched (ms), or null if unknown. */
export function pricesFetchedAt(): number | null {
  return lastAt;
}
let changes: Partial<Record<ChainId, number>> = {};

/** Price change over the last 24 hours in percent, once prices have been fetched. */
export function change24h(chain: ChainId): number | undefined {
  return changes[chain];
}

/** Turns a price like 3456.78 into millionths of a dollar. */
export function toMicros(price: number): bigint {
  return BigInt(Math.round(price * 1_000_000));
}

/** Dollar value of a fee coin balance, scaled to 18 decimals like the stablecoin total. */
export function nativeValue(balance: bigint, decimals: number, priceMicros: bigint): bigint {
  return (balance * priceMicros * 10n ** 18n) / (10n ** BigInt(decimals) * 1_000_000n);
}

export function parseChanges(json: unknown): Partial<Record<ChainId, number>> {
  const out: Partial<Record<ChainId, number>> = {};
  const data = json as Record<string, { usd_24h_change?: number } | undefined>;
  for (const [chain, id] of Object.entries(COIN_IDS) as [ChainId, string][]) {
    const c = data?.[id]?.usd_24h_change;
    if (typeof c === 'number' && Number.isFinite(c)) out[chain] = c;
  }
  return out;
}

export function parsePrices(json: unknown): NativePrices {
  const prices: NativePrices = {};
  const data = json as Record<string, { usd?: number } | undefined>;
  for (const [chain, id] of Object.entries(COIN_IDS) as [ChainId, string][]) {
    const usd = data?.[id]?.usd;
    if (typeof usd === 'number' && usd > 0) prices[chain] = toMicros(usd);
  }
  return prices;
}

/** Coinbase's ticker for each network's own coin: the backup price source. */
const COINBASE_SYMBOLS: Record<ChainId, string> = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  bsc: 'BNB',
  cronos: 'CRO',
  solana: 'SOL',
  sui: 'SUI',
};

/** Prices older than this are labelled as old on screen. */
export const PRICE_STALE_MS = 10 * 60_000;

export type PriceSource = 'CoinGecko' | 'Coinbase' | 'saved';
let lastSource: PriceSource | null = null;

/** Where the last prices came from and when, so screens can say how fresh they are. */
export function priceStatus(): { at: number | null; source: PriceSource | null; stale: boolean } {
  return { at: lastAt, source: lastSource, stale: lastAt == null || Date.now() - lastAt > PRICE_STALE_MS };
}

/**
 * When CoinGecko last updated these coins (ms): the oldest of them, so a coin it hasn't
 * refreshed for a while isn't shown as "just now".
 */
export function parseUpdatedAt(json: unknown): number | null {
  const data = json as Record<string, { last_updated_at?: number } | undefined>;
  const times = Object.values(COIN_IDS)
    .map((id) => data?.[id]?.last_updated_at)
    .filter((t): t is number => typeof t === 'number' && t > 0);
  return times.length ? Math.min(...times) * 1000 : null;
}

/** The backup: Coinbase's spot price per coin ({ data: { amount: "142.35" } }). */
export async function fetchCoinbasePrices(chains: ChainId[]): Promise<NativePrices> {
  const out: NativePrices = {};
  await Promise.all(
    chains.map(async (chain) => {
      try {
        const res = await fetch(`https://api.coinbase.com/v2/prices/${COINBASE_SYMBOLS[chain]}-USD/spot`);
        if (!res.ok) return;
        const amount = Number(((await res.json()) as { data?: { amount?: string } })?.data?.amount);
        if (Number.isFinite(amount) && amount > 0) out[chain] = toMicros(amount);
      } catch {
        // This coin stays without a backup price.
      }
    }),
  );
  return out;
}

async function savedPrices(): Promise<NativePrices> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    const stored = JSON.parse(raw) as { at?: number; prices?: Record<string, string> };
    lastAt = typeof stored.at === 'number' ? stored.at : null;
    lastSource = 'saved';
    return Object.fromEntries(Object.entries(stored.prices ?? {}).map(([k, v]) => [k, BigInt(v)])) as NativePrices;
  } catch {
    return {};
  }
}

/**
 * Current prices of BTC, ETH, BNB, CRO, SOL and SUI, from CoinGecko, or from Coinbase when
 * CoinGecko is busy. Without either, the last prices seen, labelled with their time by
 * priceStatus() so they're never shown as current.
 */
export async function fetchNativePrices(): Promise<NativePrices> {
  if (cache && Date.now() - cache.at < FRESH_MS) {
    lastAt = cache.at;
    return cache.prices;
  }
  const all = Object.keys(COIN_IDS) as ChainId[];
  let prices: NativePrices = {};
  let at = Date.now();
  let source: PriceSource = 'CoinGecko';
  try {
    const ids = Object.values(COIN_IDS).join(',');
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`,
    );
    if (!res.ok) throw new Error(`Price service returned ${res.status}`);
    const json = await res.json();
    prices = parsePrices(json);
    changes = parseChanges(json);
    at = Math.min(at, parseUpdatedAt(json) ?? at);
  } catch {
    // Try the backup below.
  }
  const missing = all.filter((c) => prices[c] == null);
  if (missing.length) {
    const backup = await fetchCoinbasePrices(missing);
    if (Object.keys(backup).length) {
      if (!Object.keys(prices).length) {
        source = 'Coinbase';
        at = Date.now();
      }
      prices = { ...prices, ...backup };
    }
  }
  if (!Object.keys(prices).length) {
    if (cache) {
      lastAt = cache.at;
      return cache.prices;
    }
    return savedPrices();
  }
  // Coins neither source answered for keep their last price.
  const merged = { ...(cache?.prices ?? {}), ...prices };
  cache = { at, prices: merged };
  lastAt = at;
  lastSource = source;
  const stored = Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, String(v)]));
  AsyncStorage.setItem(KEY, JSON.stringify({ at, prices: stored })).catch(() => {});
  return merged;
}

/** Chart ranges, in days of history. */
export const RANGES = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365 } as const;
export type Range = keyof typeof RANGES;

/** [time in ms, dollar price] points, oldest first. */
export type PricePoint = [number, number];

const historyCache = new Map<string, { at: number; points: PricePoint[] }>();

/** Price history of a fee coin over a range, from CoinGecko (cached for 10 minutes). */
export function fetchPriceHistory(chain: ChainId, range: Range): Promise<PricePoint[]> {
  return fetchCoinHistory(COIN_IDS[chain], range);
}

/** Price history of any CoinGecko coin id. */
export async function fetchCoinHistory(coinId: string, range: Range): Promise<PricePoint[]> {
  const key = `${coinId}:${range}`;
  const hit = historyCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.points;
  const res = await fetch(
    `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${RANGES[range]}`,
  );
  if (!res.ok) throw new Error(`Price service returned ${res.status}`);
  const points = parsePriceHistory(await res.json());
  if (!points.length) throw new Error('No price history');
  historyCache.set(key, { at: Date.now(), points });
  return points;
}

export function parsePriceHistory(json: unknown): PricePoint[] {
  const prices = (json as { prices?: unknown })?.prices;
  if (!Array.isArray(prices)) return [];
  return prices.filter(
    (p): p is PricePoint => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && p[1] > 0,
  );
}

/** The price at time t: the last known point at or before it (or the first point). */
export function priceAt(points: PricePoint[], t: number): number {
  let price = points[0]?.[1] ?? 0;
  for (const [at, p] of points) {
    if (at > t) break;
    price = p;
  }
  return price;
}

export interface CoinPrice {
  /** Dollars (a float: found coins can cost a tiny fraction of a cent). */
  usd: number;
  change24h?: number;
}

/** Dollar value of a found coin balance, scaled to 18 decimals like the other totals. */
export function coinValue18(balance: bigint, decimals: number, usd: number): bigint {
  const dollars = (Number(balance) / 10 ** decimals) * usd;
  return Number.isFinite(dollars) ? BigInt(Math.round(dollars * 1e6)) * 10n ** 12n : 0n;
}

const coinPriceCache = new Map<string, { at: number; price: CoinPrice | null }>();

/** Current prices of found coins by CoinGecko id (cached for 2 minutes; missing ids are left out). */
export async function fetchCoinPrices(ids: string[]): Promise<Record<string, CoinPrice>> {
  const out: Record<string, CoinPrice> = {};
  const stale = ids.filter((id) => {
    const hit = coinPriceCache.get(id);
    if (hit && Date.now() - hit.at < FRESH_MS) {
      if (hit.price) out[id] = hit.price;
      return false;
    }
    return true;
  });
  for (let i = 0; i < stale.length; i += 100) {
    const chunk = stale.slice(i, i + 100);
    try {
      const res = await fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${chunk.map(encodeURIComponent).join(',')}&vs_currencies=usd&include_24hr_change=true`,
      );
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as Record<string, { usd?: number; usd_24h_change?: number } | undefined>;
      for (const id of chunk) {
        const usd = json[id]?.usd;
        const change = json[id]?.usd_24h_change;
        const price =
          typeof usd === 'number' && usd > 0
            ? { usd, change24h: typeof change === 'number' && Number.isFinite(change) ? change : undefined }
            : null;
        coinPriceCache.set(id, { at: Date.now(), price });
        if (price) out[id] = price;
      }
    } catch {
      // Use the last price seen, if any.
      for (const id of chunk) {
        const hit = coinPriceCache.get(id);
        if (hit?.price) out[id] = hit.price;
      }
    }
  }
  return out;
}
