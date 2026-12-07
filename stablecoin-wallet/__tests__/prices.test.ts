import { formatAxisPrice, formatPrice } from '../src/lib/amount';
import { fetchNativePrices, nativeValue, parsePrices, parseUpdatedAt, priceStatus, toMicros } from '../src/lib/prices';

describe('fee coin prices', () => {
  it('reads CoinGecko prices for each network', () => {
    const prices = parsePrices({
      ethereum: { usd: 3456.78 },
      binancecoin: { usd: 612.5 },
      solana: { usd: 0 },
    });
    expect(prices).toEqual({ ethereum: 3456780000n, bsc: 612500000n });
  });

  it('values balances in dollars scaled to 18 decimals', () => {
    const usd = (v: bigint) => Number(v / 10n ** 14n) / 10_000;
    // 0.5 ETH (18 decimals) at $3,000
    expect(usd(nativeValue(5n * 10n ** 17n, 18, toMicros(3000)))).toBe(1500);
    // 2 SOL (9 decimals) at $150.25
    expect(usd(nativeValue(2_000_000_000n, 9, toMicros(150.25)))).toBe(300.5);
    // 100 CRO (18 decimals) at $0.0445
    expect(usd(nativeValue(100n * 10n ** 18n, 18, toMicros(0.0445)))).toBe(4.45);
  });

  it('uses the oldest CoinGecko update time, so a lagging coin isn’t shown as just now', () => {
    expect(parseUpdatedAt({ bitcoin: { last_updated_at: 1_700_000_100 }, solana: { last_updated_at: 1_700_000_000 } })).toBe(
      1_700_000_000_000,
    );
    expect(parseUpdatedAt({})).toBeNull();
  });
});

describe('showing prices', () => {
  it('keeps enough digits for small prices instead of rounding to $0.04', () => {
    expect(formatPrice(64213.5)).toBe('$64,213.50');
    expect(formatPrice(142.35)).toBe('$142.35');
    expect(formatPrice(0.73361)).toBe('$0.7336');
    expect(formatPrice(0.04451)).toBe('$0.04451');
    expect(formatPrice(0.00001234)).toBe('$0.00001234');
    expect(formatPrice(0)).toBe('$0');
  });

  it('labels the price axis with digits that fit its span', () => {
    expect(formatAxisPrice(146.3, 18)).toBe('$146');
    expect(formatAxisPrice(146.34, 4)).toBe('$146.3');
    expect(formatAxisPrice(0.7412, 0.05)).toBe('$0.741');
    expect(formatAxisPrice(64213, 3000)).toBe('$64,213');
  });
});

describe('when CoinGecko is busy', () => {
  it('uses Coinbase’s prices and says so', async () => {
    const urls: string[] = [];
    global.fetch = jest.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('coingecko')) return { ok: false, status: 429, json: async () => ({}) };
      const sym = /prices\/(\w+)-USD/.exec(url)![1];
      const amounts: Record<string, string> = { BTC: '64213.50', ETH: '3456.78', BNB: '612.5', CRO: '0.04451', SOL: '142.35', SUI: '0.7336' };
      return { ok: true, status: 200, json: async () => ({ data: { amount: amounts[sym] } }) };
    }) as unknown as typeof fetch;
    const prices = await fetchNativePrices();
    expect(prices.solana).toBe(toMicros(142.35));
    expect(prices.cronos).toBe(toMicros(0.04451));
    expect(Object.keys(prices).sort()).toEqual(['bitcoin', 'bsc', 'cronos', 'ethereum', 'solana', 'sui']);
    expect(priceStatus()).toMatchObject({ source: 'Coinbase', stale: false });
    expect(urls.some((u) => u.startsWith('https://api.coinbase.com/v2/prices/SOL-USD/spot'))).toBe(true);
  });
});
