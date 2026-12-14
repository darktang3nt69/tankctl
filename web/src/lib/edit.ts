/** Schedule editing rules. The device core has the final say; these catch mistakes before a save. */
import { isActive, minutes, type Window } from './schedule'

export type RelayDoc = {
  name: string; kind: 'light' | 'pump' | 'co2' | 'heater' | 'generic'; default_state: 'on' | 'off'; ceiling_s: number | null
  mode: 'auto' | 'manual'; schedule: { windows: Window[] } | null
}
export type ConfigDoc = { device: { tz: string }; relays: RelayDoc[]; ack?: { generic_unbounded?: boolean } }

// mirrors contract/config.schema.json and the core's hard_limit_s
const MAX_H = { light: 16, co2: 8, heater: 6, pump: 24, generic: 24 }
export const maxLimitHours = (kind: RelayDoc['kind']) => MAX_H[kind]

/** Minutes [start, end) that the schedule is on during weekday `dow` (Mon = 0). */
export function daySegments(ws: Window[], dow: number): [number, number][] {
  const out: [number, number][] = []
  for (let m = 0; m < 1440; m++) {
    if (!isActive(ws, m * 60, dow)) continue
    const last = out[out.length - 1]
    if (last && last[1] === m) last[1] = m + 1
    else out.push([m, m + 1])
  }
  return out
}

/** Longest unbroken on-time over a repeating week; Infinity if it never switches off. */
export function longestOnMin(ws: Window[]): number {
  let run = 0, best = 0, off = false
  for (let m = 0; m < 2 * 7 * 1440; m++) {          // two weeks, so a run across the week boundary is seen whole
    if (isActive(ws, (m % 1440) * 60, Math.floor(m / 1440) % 7)) best = Math.max(best, ++run)
    else { run = 0; off = true }
  }
  return off ? best : Infinity
}

const h = (min: number) => `${Math.round((min / 60) * 10) / 10} h`

export function relayProblems(r: RelayDoc, unboundedOk = false): string[] {
  const out: string[] = [], ws = r.schedule?.windows ?? [], max = MAX_H[r.kind]
  ws.forEach((w, i) => {
    if (!w.on || !w.off) out.push(`Window ${i + 1}: set both times.`)
    else if (minutes(w.on) === minutes(w.off)) out.push(`Window ${i + 1}: on and off times are the same.`)
    if (!w.days) out.push(`Window ${i + 1}: pick at least one day.`)
  })
  if (r.ceiling_s == null) {
    if (r.kind !== 'pump' && !(r.kind === 'generic' && unboundedOk)) out.push('A safety limit is required for this relay.')
  } else if (r.ceiling_s > max * 3600) out.push(`Safety limit must be ${max} h or less.`)
  else if (r.ceiling_s < 60) out.push('Safety limit must be at least 1 minute.')
  else if (!out.length && r.mode === 'auto' && ws.length) {
    const longest = longestOnMin(ws)
    if (longest * 60 > r.ceiling_s)
      out.push(`The schedule keeps this on for ${longest === Infinity ? 'ever' : h(longest)}, longer than the ${h(r.ceiling_s / 60)} safety limit, so the device would cut it off.`)
  }
  return out
}
