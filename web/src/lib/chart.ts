import { toUnit, type Prefs } from './prefs'
import type { Sample } from './present'

export const RANGES = [
  { id: '1h', label: '1 hour', secs: 3_600, step: 60 },
  { id: '6h', label: '6 hours', secs: 21_600, step: 120 },
  { id: '24h', label: '24 hours', secs: 86_400, step: 300 },
  { id: '7d', label: '7 days', secs: 604_800, step: 1_800 },
  { id: '30d', label: '30 days', secs: 2_592_000, step: 7_200 },
] as const
export type RangeId = (typeof RANGES)[number]['id']

type Opt = { from: number; to: number; step: number; w: number; h: number; lines?: number[]; marks?: number[]; notes?: number[] }
const r1 = (n: number) => Math.round(n * 10) / 10

/** Line paths in a w x h box (a gap of more than 3 steps starts a new path) plus summary numbers; null when there is nothing to draw. */
export function chartModel(samples: Sample[], key: 'water_temp' | 'tds', { from, to, step, w, h, lines = [], marks = [], notes = [] }: Opt) {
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
  return { paths, points, from, to, low, high, top, bottom, lines: lines.map((v) => ({ v, y: y(v) })), marks: marks.filter((m) => m >= from && m <= to).map(x), notes: notes.filter((m) => m >= from && m <= to).map(x), avg: vs.reduce((a, b) => a + b, 0) / vs.length, last: vs[vs.length - 1] }
}
export type ChartModel = NonNullable<ReturnType<typeof chartModel>>

/** The reading whose x is nearest to the given x (points are in time order). */
export function pickPoint<T extends { x: number }>(points: T[], x: number): T | null {
  return points.reduce<T | null>((best, p) => (best === null || Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best), null)
}

/** "14:35" for a one-day chart; "14 Dec, 14:35" once the range spans several days. */
export function whenLabel(ts: number, secs: number, timeZone?: string, clock: '24h' | '12h' = '24h', locale?: string) {
  const opts: Intl.DateTimeFormatOptions = { hour: clock === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: clock === '12h' ? 'h12' : 'h23', timeZone, ...(secs > 86_400 && { day: 'numeric', month: 'short' }) }
  return new Date(ts * 1000).toLocaleString(locale, opts)                 // no locale given: the browser's own
}

/** Whole local days from `from` to `to` (YYYY-MM-DD), never past now, averaged into about 300 points; null if the dates make no sense. */
export function customRange(from: string, to: string, nowSec: number) {
  const day = (d: string, add: number) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d); return m ? new Date(+m[1], +m[2] - 1, +m[3] + add).getTime() / 1000 : NaN }
  const a = day(from, 0), b = Math.min(day(to, 1) - 1, nowSec)
  if (!(a < b)) return null
  return { from: a, to: b, secs: b - a, step: Math.max(60, Math.ceil((b - a) / 300 / 60) * 60) }
}

export function toCsv(samples: Sample[], unit: Prefs['unit']) {
  const n = (v: number | null | undefined) => (v == null ? '' : v.toFixed(2))
  return `time,water_temperature_${unit},tds_ppm\n` + samples.map((x) => `${new Date(x.ts * 1000).toISOString()},${n(x.water_temp == null ? null : toUnit(x.water_temp, unit))},${n(x.tds)}\n`).join('')
}
