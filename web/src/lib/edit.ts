/** Schedule editing rules. The device core has the final say; these catch mistakes before a save. */
import { isActive, minutes, type Window } from './schedule'

export type RelayDoc = {
  name: string; kind: 'light' | 'pump' | 'co2' | 'heater' | 'generic'; gpio?: number; default_state: 'on' | 'off'; ceiling_s: number | null
  mode: 'auto' | 'manual'; schedule: { windows: Window[] } | null
}
export type SensorDoc = { id: string; kind: string; gpio: number }
export type FeederDoc = { gpio: number; angle: number; portions: number; start?: number }
/** Wiring to try on the device before it is saved (04 "trying a pin"). */
export type PinTest = { type: 'relay'; gpio: number; coil_active: string; contact: string } | ({ type: 'feeder' } & FeederDoc)
export type ConfigDoc = { schema?: number; feeder?: FeederDoc; device: { id?: string; tz: string }; relays: RelayDoc[]; sensors?: SensorDoc[]; ack?: { generic_unbounded?: boolean } }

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

export const feederProblems = (f: FeederDoc) => [
  ...(Number.isInteger(f.angle) && f.angle >= 1 && f.angle <= 180 ? [] : ['Rotation must be 1 to 180 degrees.']),
  ...(Number.isInteger(f.portions) && f.portions >= 1 && f.portions <= 5 ? [] : ['Swings per feed must be 1 to 5.']),
  ...((f.start ?? 0) >= 0 && (f.angle > 180 || (f.start ?? 0) + f.angle <= 180) ? [] : ['Start position plus rotation must stay within 180 degrees.']),
]

// mirrors contract/config.schema.json; the temperature probe's pin is fixed there
export const RELAY_PINS = [2, 4, 5, 12, 13, 14, 16, 17, 18, 19, 25, 26, 27, 32, 33]
/** These three are read while the board powers up, so what is wired to them matters. */
export const PIN_NOTES: Record<number, string> = {
  2: 'GPIO 2 is read at power-up: a relay that pulls it high can stop firmware being loaded over USB.',
  5: 'GPIO 5 clicks at power-up: the relay may switch for a moment each time the board starts.',
  12: 'GPIO 12 is read at power-up: if the relay board pulls it high, the board may not start at all. Test with a power-cycle before relying on it.',
}
export const TDS_PINS = [32, 33, 34, 35, 36, 39]
const title = (s: string) => (s === 'tds' ? 'TDS' : s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' '))

/** What else sits on this relay's or sensor's pin, as sentences. */
export function pinProblems(doc: ConfigDoc, name: string): string[] {
  const all = [...doc.relays.map((r) => ({ name: r.name, gpio: r.gpio })), ...(doc.sensors ?? []).map((s) => ({ name: s.id, gpio: s.gpio })), ...(doc.feeder ? [{ name: 'feeder', gpio: doc.feeder.gpio }] : [])]
  const mine = all.find((x) => x.name === name)?.gpio
  return all.filter((x) => x.name !== name && mine != null && x.gpio === mine).map((x) => `GPIO ${mine} is also used by ${title(x.name)}.`)
}

export function pinChanges(before: ConfigDoc, after: ConfigDoc): string[] {
  const list = (d: ConfigDoc) => [...d.relays.map((r) => [r.name, r.gpio] as const), ...(d.sensors ?? []).map((s) => [s.id, s.gpio] as const), ...(d.feeder ? [['feeder', d.feeder.gpio] as const] : [])]
  const old = new Map(list(before))
  return list(after).filter(([n, g]) => old.has(n) && old.get(n) !== g).map(([n, g]) => `${title(n)}: GPIO ${old.get(n)} to GPIO ${g}`)
}

/** Date#getTimezoneOffset() (minutes behind UTC) as the POSIX string the device wants. */
// ponytail: fixed offset, so no daylight saving; needs a zone picker if a tank ever lives somewhere with DST
export function posixTz(offsetMin: number): string {
  if (!offsetMin) return 'UTC0'
  const a = Math.abs(offsetMin), hh = Math.floor(a / 60), mm = String(a % 60).padStart(2, '0'), east = offsetMin < 0
  return `<${east ? '+' : '-'}${String(hh).padStart(2, '0')}${mm}>${east ? '-' : ''}${hh}:${mm}`
}

/** A POSIX zone ("<+0530>-5:30", "EST5") as a plain offset ("UTC+05:30"); POSIX counts west as positive. */
export function tzLabel(tz: string): string {
  const m = /^(?:<[^>]*>|[A-Za-z]{3,})([+-]?)(\d{1,2})(?::(\d{2}))?/.exec(tz)
  if (!m) return tz
  const mm = m[3] ?? '00'
  return +m[2] || +mm ? `UTC${m[1] === '-' ? '+' : '-'}${m[2].padStart(2, '0')}:${mm}` : 'UTC'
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
    if (r.kind !== 'pump' && !(r.kind === 'generic' && unboundedOk)) out.push('An auto-off time is required for this one.')
  } else if (r.ceiling_s > max * 3600) out.push(`Auto-off must be ${max} h or less.`)
  else if (r.ceiling_s < 60) out.push('Auto-off must be at least 1 minute.')
  else if (!out.length && r.mode === 'auto' && ws.length) {
    const longest = longestOnMin(ws)
    if (longest * 60 > r.ceiling_s)
      out.push(`The schedule keeps this on for ${longest === Infinity ? 'ever' : h(longest)}, longer than the ${h(r.ceiling_s / 60)} auto-off time, so the device would cut it off.`)
  }
  return out
}
