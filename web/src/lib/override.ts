import { isActive, nextEdge, type Window } from './schedule'
import { hhmm } from './prefs'

export const PRESETS = [
  { key: '15m', label: '15 min', s: 900 }, { key: '1h', label: '1 hour', s: 3600 },
  { key: '4h', label: '4 hours', s: 14400 }, { key: 'edge', label: 'Until next schedule change', s: 0 },
] as const
export type PresetKey = (typeof PRESETS)[number]['key']
const MAX_TTL = 86400                                                   // device limit (03 §6)

export function ttlFor(key: PresetKey, ws: Window[] | null, sodSec: number, dow: number): number {
  const p = PRESETS.find((x) => x.key === key)!
  if (key !== 'edge') return p.s
  const e = ws?.length ? nextEdge(ws, sodSec, dow) : null
  return e ? Math.min(MAX_TTL, Math.max(1, e.inMin * 60 - (sodSec % 60))) : MAX_TTL
}

/** What the relay does once the override ends (07 §1.3 #2); preview only, computed from the intended schedule. */
export function expiryText(ws: Window[] | null, defaultState: 'on' | 'off', sodSec: number, dow: number, ttlSec: number, clock: '12h' | '24h' = '24h'): string {
  if (!ws?.length) return `then returns to its default: ${defaultState.toUpperCase()}`
  const t = sodSec + ttlSec, dayAdd = Math.floor(t / 86400), sod = t % 86400, d = (dow + dayAdd) % 7
  const active = isActive(ws, sod, d), e = nextEdge(ws, sod, d)
  if (!e) return `then returns to schedule: ${active ? 'ON' : 'OFF'}`
  const day = dayAdd + e.dayOffset, at = hhmm(e.at, clock)
  const when = day === 0 ? at : day === 1 ? `tomorrow ${at}` : `in ${day} days ${at}`
  return active ? `then returns to schedule: ON until ${when}` : `then returns to schedule: OFF, next ON ${day === 0 ? 'at ' : day === 1 ? 'tomorrow at ' : `in ${day} days at `}${at}`
}
