import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Line, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { formatAxisPrice, formatPrice } from '../lib/amount';
import { RANGES, type PricePoint, type Range } from '../lib/prices';
import { colors, Text } from './ui';

/** A smooth-enough line chart with a soft fill under it. Values are plotted left to right. */
export function LineChart({
  values,
  height = 140,
  color = colors.text,
  flat,
}: {
  values: number[];
  height?: number;
  color?: string;
  /** Draw a flat line in the middle, e.g. for a stablecoin that stays at $1. */
  flat?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const pad = 4;
  let line = '';
  let area = '';
  if (width > 0 && values.length > 1) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => [
      pad + (i * (width - 2 * pad)) / (values.length - 1),
      flat || max === min ? height / 2 : pad + (height - 2 * pad) * (1 - (v - min) / span),
    ]);
    line = 'M' + pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L');
    area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${height} L${pts[0][0].toFixed(1)},${height} Z`;
  }
  return (
    <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {line ? (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.28} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={area} fill="url(#fill)" />
          <Path d={line} fill="none" stroke={color} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
        </Svg>
      ) : (
        <Svg width={width} height={height}>
          <Line x1={pad} x2={Math.max(pad, width - pad)} y1={height / 2} y2={height / 2} stroke={colors.border} strokeWidth={2} strokeDasharray="6 6" />
        </Svg>
      )}
    </View>
  );
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function hourLabel(d: Date, minutes = false): string {
  const h = d.getHours() % 12 || 12;
  const m = d.getMinutes();
  return `${h}${minutes ? `:${String(m).padStart(2, '0')}` : ''} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}

/** Axis label for a time on the chart, by range: "9 am", "Wed", "3 Dec", "Mar". */
export function axisTime(t: number, range: Range): string {
  const d = new Date(t);
  if (range === '1D') return hourLabel(d);
  if (range === '1W') return DAYS[d.getDay()];
  if (range === '1M') return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return MONTHS[d.getMonth()];
}

/** The moment under the finger: "2:15 pm", "Wed 3 Dec, 2 pm", "3 Dec 2026". */
export function scrubTime(t: number, range: Range): string {
  const d = new Date(t);
  if (range === '1D') return hourLabel(d, true);
  if (range === '1W' || range === '1M') return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${hourLabel(d)}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * A price chart: price labels on the right, times along the bottom, the high and low
 * marked, the current price tagged at the end, and touch-and-slide to read any moment.
 * Points are [time ms, dollars], oldest first.
 */
export function PriceChart({
  points,
  range,
  color = colors.text,
  height = 200,
  onScrub,
}: {
  points: PricePoint[];
  range: Range;
  color?: string;
  height?: number;
  /** Called with the point under the finger, and null when it lifts. */
  onScrub?: (point: PricePoint | null) => void;
}) {
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const L = 4;
  const R = 58; // room for price labels
  const T = 18; // room for the "High" label
  const B = 20; // room for time labels
  const ok = width > R + 40 && points.length > 1;

  const values = points.map((p) => p[1]);
  const min = ok ? Math.min(...values) : 0;
  const max = ok ? Math.max(...values) : 1;
  const pad = (max - min || max * 0.01 || 1) * 0.08;
  const lo = min - pad;
  const hi = max + pad;
  const plotW = width - L - R;
  const x = (i: number) => L + (i * plotW) / (points.length - 1);
  const y = (v: number) => T + (height - T - B) * (1 - (v - lo) / (hi - lo));

  const pick = (px: number) => {
    if (!ok) return;
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((px - L) / plotW) * (points.length - 1))));
    setScrub(i);
    onScrub?.(points[i]);
  };
  const release = () => {
    setScrub(null);
    onScrub?.(null);
  };

  let line = '';
  let area = '';
  if (ok) {
    line = 'M' + points.map((p, i) => `${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' L');
    area = `${line} L${x(points.length - 1).toFixed(1)},${height - B} L${x(0).toFixed(1)},${height - B} Z`;
  }
  const iHigh = values.indexOf(max);
  const iLow = values.indexOf(min);
  const last = points.length - 1;
  const anchor = (i: number) => (x(i) < L + 40 ? 'start' : x(i) > L + plotW - 40 ? 'end' : 'middle');
  const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * (k + 0.5)) / 4);
  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * last));

  return (
    <View
      style={{ height }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => ok}
      onMoveShouldSetResponder={() => ok}
      onResponderGrant={(e) => pick(e.nativeEvent.locationX)}
      onResponderMove={(e) => pick(e.nativeEvent.locationX)}
      onResponderRelease={release}
      onResponderTerminate={release}
      // Keep the finger on the chart while sliding sideways, instead of scrolling the page.
      onResponderTerminationRequest={() => false}
    >
      {ok ? (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="pfill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.25} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {ticks.map((v) => (
            <Line key={`g${v}`} x1={L} x2={L + plotW} y1={y(v)} y2={y(v)} stroke={colors.border} strokeDasharray="3 4" />
          ))}
          {ticks.map((v) => (
            <SvgText key={`t${v}`} x={width - R + 6} y={y(v) + 4} fontSize={11} fill={colors.muted}>
              {formatAxisPrice(v, hi - lo)}
            </SvgText>
          ))}
          {timeTicks.map((i, k) => (
            <SvgText
              key={`x${k}`}
              x={x(i)}
              y={height - 5}
              fontSize={10.5}
              fill={colors.muted}
              textAnchor={k === 0 ? 'start' : k === timeTicks.length - 1 ? 'end' : 'middle'}
            >
              {axisTime(points[i][0], range)}
            </SvgText>
          ))}
          <Path d={area} fill="url(#pfill)" />
          <Path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
          {max > min ? (
            <>
              <Circle cx={x(iHigh)} cy={y(max)} r={3.5} fill={colors.success} />
              <SvgText x={x(iHigh)} y={y(max) - 6} fontSize={10.5} fontWeight="700" fill={colors.success} textAnchor={anchor(iHigh)}>
                {`High ${formatPrice(max)}`}
              </SvgText>
              <Circle cx={x(iLow)} cy={y(min)} r={3.5} fill={colors.pinkDark} />
              <SvgText x={x(iLow)} y={y(min) + 15} fontSize={10.5} fontWeight="700" fill={colors.pinkDark} textAnchor={anchor(iLow)}>
                {`Low ${formatPrice(min)}`}
              </SvgText>
            </>
          ) : null}
          {scrub == null ? (
            <>
              <Circle cx={x(last)} cy={y(values[last])} r={5.5} fill={color} stroke="#fff" strokeWidth={2.5} />
              <Rect x={width - R + 2} y={y(values[last]) - 10} width={R - 2} height={20} rx={6} fill={color} />
              <SvgText x={width - R / 2 + 1} y={y(values[last]) + 4} fontSize={10.5} fontWeight="800" fill="#fff" textAnchor="middle">
                {formatPrice(values[last])}
              </SvgText>
            </>
          ) : (
            <>
              <Line x1={x(scrub)} x2={x(scrub)} y1={T - 4} y2={height - B} stroke={colors.text} strokeWidth={1.5} />
              <Circle cx={x(scrub)} cy={y(values[scrub])} r={6} fill={colors.text} stroke="#fff" strokeWidth={2.5} />
            </>
          )}
        </Svg>
      ) : (
        <Svg width={width} height={height}>
          <Line x1={L} x2={Math.max(L, width - L)} y1={height / 2} y2={height / 2} stroke={colors.border} strokeWidth={2} strokeDasharray="6 6" />
        </Svg>
      )}
    </View>
  );
}

/** 1D / 1W / 1M / 1Y pills. */
export function RangeTabs({ value, onChange, dark }: { value: Range; onChange: (r: Range) => void; dark?: boolean }) {
  return (
    <View style={s.tabs}>
      {(Object.keys(RANGES) as Range[]).map((r) => {
        const on = r === value;
        return (
          <Pressable
            key={r}
            onPress={() => onChange(r)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            hitSlop={6}
            style={[s.tab, dark ? s.tabOnHoney : s.tabPlain, on && s.tabOn]}
          >
            <Text style={[s.tabText, on && s.tabTextOn]}>{r}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const RANGE_WORDS: Record<Range, string> = { '1D': 'today', '1W': 'this week', '1M': 'this month', '1Y': 'this year' };

/** "▲ $12.40 this week" in green, or "▼ …" in pink. */
export function ChangeLabel({ change, percent, range }: { change: number; percent?: number; range: Range }) {
  const up = change >= 0;
  const amount = Math.abs(change).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = percent != null && Number.isFinite(percent) ? ` (${Math.abs(percent).toFixed(1)}%)` : '';
  return (
    <Text style={[s.change, { color: up ? colors.success : colors.pinkDark }]}>
      {up ? '▲' : '▼'} ${amount}
      {pct} <Text style={s.changeWhen}>{RANGE_WORDS[range]}</Text>
    </Text>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  tab: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999 },
  tabPlain: { backgroundColor: colors.card, borderWidth: 2, borderColor: colors.border },
  tabOnHoney: { backgroundColor: 'rgba(255,255,255,0.6)' },
  tabOn: { backgroundColor: colors.text, borderColor: colors.text },
  tabText: { fontSize: 13, fontWeight: '600' },
  tabTextOn: { color: colors.honey },
  change: { fontSize: 14, fontWeight: '700' },
  changeWhen: { fontSize: 13, fontWeight: '500', color: colors.muted },
});
