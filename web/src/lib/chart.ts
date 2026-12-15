import type { Sample } from './present'

export const RANGES = [
  { id: '24h', label: '24 hours', secs: 86_400, step: 300 },
  { id: '7d', label: '7 days', secs: 604_800, step: 1_800 },
  { id: '30d', label: '30 days', secs: 2_592_000, step: 7_200 },
] as const
export type RangeId = (typeof RANGES)[number]['id']

type Opt = { from: number; to: number; step: number; w: number; h: number; lines?: number[]; marks?: number[] }
const r1 = (n: number) => Math.round(n * 10) / 10

/** Line paths in a w x h box (a gap of more than 3 steps starts a new path) plus summary numbers; null when there is nothing to draw. */
export function chartModel(samples: Sample[], key: 'water_temp' | 'tds', { from, to, step, w, h, lines = [], marks = [] }: Opt) {
  const pts = samples.flatMap((x) => (x[key] == null ? [] : [{ ts: x.ts, v: x[key] as number }]))
  if (pts.length < 2) return null
  const vs = pts.map((p) => p.v), low = Math.min(...vs), high = Math.max(...vs)
  const x = (ts: number) => r1(((ts - from) / (to - from || 1)) * w)
  const top = Math.max(high, ...lines), bottom = Math.min(low, ...lines)            // limits widen the plot so they are always visible
  const y = (v: number) => r1(top === bottom ? h / 2 : h - ((v - bottom) / (top - bottom)) * h)
  const paths: string[] = [], points = pts.map((p) => ({ ts: p.ts, v: p.v, x: x(p.ts), y: y(p.v) }))
  pts.forEach((p, i) => {
    const cmd = i === 0 || p.ts - pts[i - 1].ts > 3 * step ? 'M' : 'L'
    if (cmd === 'M') paths.push('')
    paths[paths.length - 1] += `${paths[paths.length - 1] ? ' ' : ''}${cmd}${x(p.ts)},${y(p.v)}`
  })
  return { paths, points, from, to, low, high, top, bottom, lines: lines.map((v) => ({ v, y: y(v) })), marks: marks.filter((m) => m >= from && m <= to).map(x), avg: vs.reduce((a, b) => a + b, 0) / vs.length, last: vs[vs.length - 1] }
}
export type ChartModel = NonNullable<ReturnType<typeof chartModel>>

/** The reading whose x is nearest to the given x (points are in time order). */
export function pickPoint<T extends { x: number }>(points: T[], x: number): T | null {
  return points.reduce<T | null>((best, p) => (best === null || Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best), null)
}

/** "14:35" for a one-day chart; "14 Dec, 14:35" once the range spans several days. */
export function whenLabel(ts: number, secs: number, timeZone?: string, clock: '24h' | '12h' = '24h') {
  const opts: Intl.DateTimeFormatOptions = { hour: clock === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: clock === '12h' ? 'h12' : 'h23', timeZone, ...(secs > 86_400 && { day: 'numeric', month: 'short' }) }
  return new Date(ts * 1000).toLocaleString('en-GB', opts)
}
