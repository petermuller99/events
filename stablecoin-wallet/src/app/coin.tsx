import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { LineChart, PriceChart, RangeTabs, scrubTime } from '../components/Chart';
import { ArrowDown, ArrowUp } from '../components/icons';
import { ActivityRow, ListCard, TokenBadge } from '../components/money';
import { colors, Row, Screen, shortAddress, Text } from '../components/ui';
import { formatAmount, formatDollars, formatPrice } from '../lib/amount';
import { CHAIN_IDS, getChain, type ChainId } from '../lib/config';
import { foundCoin, setHiddenByYou } from '../lib/found';
import {
  coinValue18,
  fetchCoinHistory,
  fetchCoinPrices,
  fetchNativePrices,
  fetchPriceHistory,
  nativeValue,
  priceStatus,
  type NativePrices,
  type PricePoint,
  type Range,
} from '../lib/prices';
import { fetchChainBalances, findAsset, isStable, listAssets, priceIdOf, type AssetId } from '../lib/wallet';
import { useActivity } from '../state/ActivityContext';
import { useUnlockedWallet } from '../state/WalletContext';

const RANGE_WORDS: Record<Range, string> = { '1D': 'today', '1W': 'this week', '1M': 'this month', '1Y': 'this year' };
const RANGE_STARTS: Record<Range, string> = { '1D': 'the day', '1W': 'the week', '1M': 'the month', '1Y': 'the year' };

function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

const LINE_COLORS: Record<string, string> = {
  USDT: '#26A17B',
  USDC: '#2775CA',
  bitcoin: '#F7931A',
  ethereum: '#627EEA',
  bsc: '#E0A800',
  hyperevm: '#2FBF9F',
  solana: '#14B87A',
};

/** One coin: what you hold, its price chart, Send/Receive and its recent activity. */
export default function Coin() {
  const params = useLocalSearchParams<{ chain?: string; asset?: string }>();
  const { keys, mode } = useUnlockedWallet();
  const activity = useActivity();
  const chainId = CHAIN_IDS.includes(params.chain as ChainId) ? (params.chain as ChainId) : 'ethereum';
  const chain = getChain(mode, chainId);
  const asset = findAsset(mode, chainId, params.asset as AssetId) ?? listAssets(mode, chainId)[0];
  const stable = isStable(asset);
  const found = asset.found;
  const foundInfo = found && asset.contract ? foundCoin(chainId, asset.contract) : undefined;

  const [balance, setBalance] = useState<bigint | null>(null);
  const [prices, setPrices] = useState<NativePrices>({});
  const [foundPrice, setFoundPrice] = useState<{ usd: number } | null>(null);
  const [range, setRange] = useState<Range>('1W');
  const [history, setHistory] = useState<{ range: Range; points: PricePoint[] | 'error' } | null>(null);
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  useEffect(() => {
    let current = true;
    const coinId = priceIdOf(asset);
    Promise.all([
      fetchChainBalances(mode, keys, chainId),
      fetchNativePrices(),
      coinId ? fetchCoinPrices([coinId]) : Promise.resolve(null),
    ]).then(([b, p, fp]) => {
      if (!current) return;
      setBalance(b.assets.find((a) => a.asset.id === asset.id)?.balance ?? 0n);
      setPrices(p);
      setLoadedAt(Date.now());
      if (coinId) setFoundPrice(fp?.[coinId] ?? null);
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, keys, chainId, asset.id, asset.priceId, found?.coingeckoId]);

  useEffect(() => {
    if (stable) return;
    let current = true;
    const coinId = priceIdOf(asset);
    (coinId ? fetchCoinHistory(coinId, range) : fetchPriceHistory(chainId, range)).then(
      (points) => current && setHistory({ range, points }),
      () => current && setHistory({ range, points: 'error' }),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stable, chainId, range, found, asset.priceId]);

  const price = prices[chainId];
  const value =
    balance == null
      ? null
      : priceIdOf(asset)
        ? foundPrice
          ? coinValue18(balance, asset.decimals, foundPrice.usd)
          : null
        : stable
          ? balance * 10n ** BigInt(18 - asset.decimals)
          : price != null
            ? nativeValue(balance, asset.decimals, price)
            : null;
  const points = history?.range === range ? history.points : null;
  const loaded = Array.isArray(points) && points.length > 1 ? points : null;
  // Today's price, the same one Home and the coin list use.
  const nowUsd = priceIdOf(asset) ? (foundPrice?.usd ?? null) : price != null ? Number(price) / 1e6 : null;
  // The chart always ends at today's price, so the line and the big number agree.
  const chartPoints: PricePoint[] | null = loaded
    ? nowUsd != null && loadedAt > loaded[loaded.length - 1][0]
      ? [...loaded, [loadedAt, nowUsd]]
      : loaded
    : null;
  const shown = scrub ?? (chartPoints ? chartPoints[chartPoints.length - 1] : null);
  const shownUsd = scrub ? scrub[1] : (nowUsd ?? shown?.[1] ?? null);
  const startUsd = chartPoints?.[0][1];
  const priceChange = shownUsd != null && startUsd ? shownUsd - startUsd : null;
  const vals = chartPoints?.map((p) => p[1]) ?? [];
  const high = vals.length ? Math.max(...vals) : null;
  const low = vals.length ? Math.min(...vals) : null;
  const status = priceStatus();
  const color = found ? '#8A5CF6' : (LINE_COLORS[stable ? asset.symbol : chainId] ?? colors.text);
  const hide = async () => {
    if (!asset.contract) return;
    await setHiddenByYou(chainId, asset.contract, true);
    router.back();
  };
  const recent = activity.items.filter((i) => i.chain === chainId && i.assetId === asset.id).slice(0, 5);

  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <View style={s.header}>
        <TokenBadge symbol={asset.symbol} chain={chainId} native={!asset.contract} found={!!found} size={44} />
        <View style={{ flex: 1 }}>
          <Text style={s.symbol}>{asset.symbol}</Text>
          <Text style={s.muted} numberOfLines={1}>
            {found ? `${found.name} · ${chain.name}` : asset.project ? `${asset.project} · ${chain.name}` : chain.name}
          </Text>
        </View>
      </View>

      {stable ? (
        <>
          <View>
            <Text style={s.muted}>You have</Text>
            <Text style={s.value} adjustsFontSizeToFit numberOfLines={1}>
              {value != null ? `$${formatDollars(value, 18)}` : '…'}
            </Text>
            {balance != null ? (
              <Text style={s.amount}>
                {formatAmount(balance, asset.decimals, 2, 2)} {asset.symbol}
              </Text>
            ) : null}
          </View>
          <View style={s.stablePill}>
            <Text style={s.stablePillText}>≈ $1.00 always</Text>
          </View>
          <LineChart values={[1, 1]} flat color={color} />
        </>
      ) : (
        <>
          <View>
            <Text style={s.muted}>{scrub ? scrubTime(scrub[0], range) : `1 ${asset.symbol} is worth`}</Text>
            <Text style={s.value} adjustsFontSizeToFit numberOfLines={1}>
              {shownUsd != null ? formatPrice(shownUsd) : '…'}
            </Text>
            {priceChange != null && startUsd ? (
              <Text style={[s.change, { color: priceChange >= 0 ? colors.success : colors.pinkDark }]}>
                {priceChange >= 0 ? '▲' : '▼'} {formatPrice(Math.abs(priceChange))} ({Math.abs((priceChange / startUsd) * 100).toFixed(1)}%){' '}
                {scrub ? `since the start of ${RANGE_STARTS[range]}` : RANGE_WORDS[range]}
              </Text>
            ) : null}
            {!scrub && !priceIdOf(asset) && status.at != null ? (
              <Text style={[s.fresh, status.stale && { color: '#B7791F' }]}>
                {status.stale ? '⏳ ' : '● '}
                {status.stale ? `Price from ${ago(status.at)} · couldn’t refresh` : `Price updated ${ago(status.at)} · ${status.source}`}
              </Text>
            ) : null}
            {!scrub && priceIdOf(asset) ? <Text style={s.fresh}>● Price from CoinGecko</Text> : null}
          </View>

          {chartPoints ? (
            <PriceChart points={chartPoints} range={range} color={color} onScrub={setScrub} />
          ) : (
            <View style={s.chartEmpty}>
              <Text style={s.muted}>{points === 'error' ? 'Couldn’t load prices. Try again later.' : 'Loading prices…'}</Text>
            </View>
          )}
          <RangeTabs value={range} onChange={setRange} />
          <View style={s.info}>
            {high != null && low != null ? (
              <>
                <Row label={`High ${RANGE_WORDS[range]}`} value={formatPrice(high)} />
                <Row label={`Low ${RANGE_WORDS[range]}`} value={formatPrice(low)} />
              </>
            ) : null}
            <Row
              label="You have"
              value={
                balance == null
                  ? '…'
                  : `${formatAmount(balance, asset.decimals, 6)} ${asset.symbol}${value != null ? ` = $${formatDollars(value, 18)}` : ''}`
              }
            />
          </View>
          {chartPoints ? <Text style={s.hint}>👆 Touch and slide along the chart to see the price at any time.</Text> : null}
        </>
      )}

      {chainId === 'bitcoin' ? (
        <View style={[s.note, { backgroundColor: '#FFF0C2' }]}>
          <Text style={s.noteText}>
            🐝 Bitcoin’s price goes up and down, sometimes a lot. Great for saving over years, not for spending today.
          </Text>
        </View>
      ) : null}
      {asset.about ? (
        <>
          <View style={s.earn}>
            <Text style={s.earnTitle}>💰 How {asset.symbol} earns</Text>
            <Text style={s.earnText}>{asset.about}</Text>
          </View>
          <View style={[s.note, { backgroundColor: '#FFE6C7' }]}>
            <Text style={s.noteText}>
              🐝 Earning money doesn’t make it safe: {asset.symbol}’s price can fall a lot, and the project can change how
              it shares what it earns.
            </Text>
          </View>
          <View style={s.info}>
            <Row label="Token" value={shortAddress(asset.contract ?? '')} mono />
          </View>
        </>
      ) : null}
      {found ? (
        <>
          <View style={[s.note, { backgroundColor: '#FFE6C7' }]}>
            <Text style={s.noteText}>
              🐝 Pearl Wallet found this coin in the wallet by itself. It’s not a stable dollar: its price can go up,
              down, or to zero.
            </Text>
          </View>
          <View style={s.info}>
            <Row label="Contract" value={shortAddress(asset.contract ?? '')} mono />
            <Row label="Listed on CoinGecko" value="✓ Yes" />
            {foundInfo?.volume != null ? (
              <Row label="Traded in the last day" value={`$${Math.round(foundInfo.volume).toLocaleString()}`} />
            ) : null}
          </View>
        </>
      ) : null}
      {stable ? (
        <View style={s.note}>
          <Text style={s.noteText}>
            🐝 {asset.symbol} is a stable dollar: 1 {asset.symbol} is always worth about $1, so your savings don’t go up
            and down.
          </Text>
        </View>
      ) : null}

      <View style={s.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/send', params: { chain: chainId, asset: asset.id } })}
          style={({ pressed }) => [s.action, s.send, pressed && s.pressed]}
        >
          <ArrowUp color={colors.pinkDark} size={20} />
          <Text style={s.actionText}>Send</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/receive', params: { chain: chainId } })}
          style={({ pressed }) => [s.action, s.receive, pressed && s.pressed]}
        >
          <ArrowDown color={colors.skyDark} size={20} />
          <Text style={s.actionText}>Receive</Text>
        </Pressable>
      </View>
      {found && asset.contract ? (
        <Pressable accessibilityRole="button" onPress={hide} style={({ pressed }) => [s.hide, pressed && { opacity: 0.7 }]}>
          <Text style={s.actionText}>🙈 Hide this coin</Text>
        </Pressable>
      ) : null}
      {found ? (
        <Text style={s.muted}>
          Sending is a plain transfer, like USDT. Pearl Wallet never gives a coin permission to spend your money.
        </Text>
      ) : null}

      {recent.length ? (
        <>
          <Text style={s.section}>Recent</Text>
          <ListCard>
            {recent.map((item, i) => (
              <ActivityRow
                key={item.id}
                item={item}
                mode={mode}
                last={i === recent.length - 1}
                onPress={() => router.push({ pathname: '/tx', params: { id: item.id } })}
              />
            ))}
          </ListCard>
        </>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  symbol: { fontSize: 22, fontWeight: '700' },
  muted: { fontSize: 14, color: colors.muted },
  value: { fontSize: 44, fontWeight: '700', letterSpacing: -1 },
  amount: { fontSize: 15, color: colors.muted },
  stablePill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  stablePillText: { fontSize: 13, fontWeight: '600' },
  chartEmpty: { height: 140, alignItems: 'center', justifyContent: 'center' },
  note: { backgroundColor: '#DDF5E5', borderRadius: 18, padding: 12 },
  noteText: { fontSize: 14, fontWeight: '600', lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 12 },
  action: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    paddingVertical: 14,
    borderBottomWidth: 4,
  },
  send: { backgroundColor: colors.pinkLight, borderBottomColor: '#F2BCC6' },
  receive: { backgroundColor: colors.skyLight, borderBottomColor: '#BFE0F7' },
  pressed: { transform: [{ translateY: 2 }], borderBottomWidth: 2 },
  actionText: { fontSize: 17, fontWeight: '700' },
  section: { fontSize: 18, fontWeight: '700' },
  change: { fontSize: 14, fontWeight: '700' },
  fresh: { fontSize: 12, color: colors.muted, marginTop: 2 },
  hint: { fontSize: 12.5, color: colors.muted, textAlign: 'center' },
  earn: {
    backgroundColor: '#ECE4FB',
    borderRadius: 22,
    borderWidth: 2.5,
    borderColor: colors.text,
    borderBottomWidth: 6,
    padding: 14,
    gap: 6,
  },
  earnTitle: { fontSize: 16, fontWeight: '700' },
  earnText: { fontSize: 14, lineHeight: 20 },
  info: { backgroundColor: colors.card, borderRadius: 18, borderWidth: 2, borderColor: colors.border, padding: 12, gap: 6 },
  hide: {
    alignItems: 'center',
    borderRadius: 22,
    paddingVertical: 12,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.border,
    borderBottomWidth: 4,
  },
});
