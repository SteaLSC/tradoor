/** Chart timeframes, in TradingView's spelling. The engine validates every one
 *  it is handed; this table exists so the toolbar can render without waiting
 *  for the worker to start. */

export interface TimeframeDef {
  value: string;
  label: string;
  name: string;
  /** Whether the exchange streams a candle of this length. Folded timeframes
   *  (2D, 2W, 3M…) show closed candles only. */
  live: boolean;
}

/** The longest of each unit a reader's own may be (`ChartTimeframe::parse`; the menu says why in lib/timeframe-input). */
export const UNIT_MAX: Record<string, number> = { m: 719, h: 23, d: 365, w: 52, M: 24 };
const UNIT_NAME: Record<string, string> = { m: 'minute', h: 'hour', d: 'day', w: 'week', M: 'month' };
const ONE: Record<string, string[]> = { '1d': ['D', 'Daily'], '1w': ['W', 'Weekly'], '1M': ['M', 'Monthly'] };

/** A built-in, or a count and a unit; whole hours are spelt in hours. */
export const isTimeframe = (v: unknown): v is string => {
  const m = typeof v === 'string' && /^([1-9]\d{0,2})([mhdwM])$/.exec(v);
  return !!m && +m[1]! <= UNIT_MAX[m[2]!]! && (m[2] !== 'm' || +m[1]! % 60 > 0);
};

/** `7m` `3h` stay as they are; days and weeks take capitals: 2D, 3W. */
export const tfLabel = (tf: string): string => ONE[tf]?.[0] ?? tf.replace(/[dw]$/, (u) => u.toUpperCase());

export function tfName(tf: string): string {
  const n = Number.parseInt(tf, 10);
  return ONE[tf]?.[1] ?? `${n} ${UNIT_NAME[tf.slice(-1)]}${n > 1 ? 's' : ''}`;
}

export const TIMEFRAMES: readonly TimeframeDef[] = '1m 5m 15m 30m 1h 2h 4h 6h 12h 1d 2d 3d 1w 2w 1M 3M 6M 12M'
  .split(' ')
  .map((value) => ({ value, label: tfLabel(value), name: tfName(value), live: !/^([2-9]|1\d)[dwM]$/.test(value) }));

/** The chart bar's buttons until the reader stars their own (`WorkspaceDoc.timeframes`). */
export const FAVORITE_TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

/** Minutes, hours, days, weeks, months: the menu's column. */
export const tfGroup = (tf: string): number => 'mhdwM'.indexOf(tf.slice(-1));

const APPROX_MS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000, M: 2_592_000_000 };

/** Roughly how long one bar is; a month counts as thirty days. */
export const tfMs = (tf: string): number => (Number.parseInt(tf, 10) || 1) * (APPROX_MS[tf.slice(-1)] ?? 60_000);

/** Shortest first; 7D before W, which lasts as long. */
export const tfCompare = (a: string, b: string): number => tfMs(a) - tfMs(b) || tfGroup(a) - tfGroup(b);

/** Is `a` longer than `b`? */
export const tfLonger = (a: string, b: string): boolean => tfCompare(a, b) > 0;

/** The built-in timeframes and the reader's own, shortest first. */
export const allTimeframes = (own: readonly string[]): string[] => [...new Set([...TIMEFRAMES.map((t) => t.value), ...own.filter(isTimeframe)])].sort(tfCompare);

/** One step shorter or longer through `list`, stopping at either end. */
export function stepTimeframe(tf: string, delta: number, list: readonly string[] = allTimeframes([])): string {
  const i = list.indexOf(tf);
  // One of the reader's own since taken out: from where it would stand.
  const at = i >= 0 ? i : list.filter((t) => tfLonger(tf, t)).length - (delta > 0 ? 1 : 0);
  return list[Math.max(0, Math.min(list.length - 1, at + delta))] ?? tf;
}
