import type { Sample } from './present'

export const RANGES = [
  { id: '24h', label: '24 hours', secs: 86_400, step: 300 },
  { id: '7d', label: '7 days', secs: 604_800, step: 1_800 },
  { id: '30d', label: '30 days', secs: 2_592_000, step: 7_200 },
] as const
export type RangeId = (typeof RANGES)[number]['id']

type Opt = { from: number; to: number; step: number; w: number; h: number }
const r1 = (n: number) => Math.round(n * 10) / 10

/** Line paths in a w x h box (a gap of more than 3 steps starts a new path) plus summary numbers; null when there is nothing to draw. */
export function chartModel(samples: Sample[], key: 'water_temp' | 'tds', { from, to, step, w, h }: Opt) {
  const pts = samples.flatMap((x) => (x[key] == null ? [] : [{ ts: x.ts, v: x[key] as number }]))
  if (pts.length < 2) return null
  const vs = pts.map((p) => p.v), low = Math.min(...vs), high = Math.max(...vs)
  const x = (ts: number) => r1(((ts - from) / (to - from || 1)) * w)
  const y = (v: number) => r1(high === low ? h / 2 : h - ((v - low) / (high - low)) * h)
  const paths: string[] = []
  pts.forEach((p, i) => {
    const cmd = i === 0 || p.ts - pts[i - 1].ts > 3 * step ? 'M' : 'L'
    if (cmd === 'M') paths.push('')
    paths[paths.length - 1] += `${paths[paths.length - 1] ? ' ' : ''}${cmd}${x(p.ts)},${y(p.v)}`
  })
  return { paths, low, high, avg: vs.reduce((a, b) => a + b, 0) / vs.length, last: vs[vs.length - 1] }
}
export type ChartModel = NonNullable<ReturnType<typeof chartModel>>
