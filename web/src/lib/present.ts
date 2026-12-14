/** Words and groupings for the screens: machine values in, sentences out. */
import { nextEdge, type Window } from './schedule'
import type { TankView } from './status'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')

const REASON: Record<string, string> = {
  schedule: 'Following schedule', override: 'Manual override', default: 'Default state', manual_hold: 'Held manually',
  fail_safe: 'Fail-safe (clock untrusted)', cutoff_latched: 'Cut off for safety', config_invalid: 'Safe mode (bad settings)',
}
export const reasonText = (r: string) => REASON[r] ?? r.replaceAll('_', ' ')

export type RelayKind = 'light' | 'pump' | 'air' | 'heater' | 'generic'
export const relayKind = (name: string): RelayKind =>
  /light|lamp/.test(name) ? 'light' : /pump|filter/.test(name) ? 'pump' : /co2|air/.test(name) ? 'air' : /heat/.test(name) ? 'heater' : 'generic'

export function nextChangeText(ws: Window[] | null, sod: number, dow: number): string | null {
  const e = ws?.length ? nextEdge(ws, sod, dow) : null
  if (!e) return null
  const day = e.dayOffset === 0 ? '' : e.dayOffset === 1 ? 'tomorrow ' : `in ${e.dayOffset} days `
  return `Next: ${e.on ? 'on' : 'off'} ${day}at ${e.at}`
}

export type EventTone = 'normal' | 'warning' | 'critical'
export function describeEvent({ type, data }: { type: string; data: Record<string, any> }): { title: string; detail: string; tone: EventTone } {
  const relay = data.relay ? cap(String(data.relay)) : 'Relay'
  const out = (title: string, detail = '', tone: EventTone = 'normal') => ({ title, detail, tone })
  switch (type) {
    case 'relay_changed': return out(`${relay} turned ${data.on ? 'on' : 'off'}`, reasonText(String(data.reason)))
    case 'override_started': return out(`${relay} override started`, `Forced ${data.state}`)
    case 'override_ended': return out(`${relay} override ended`, data.reason === 'cancelled' ? 'Cancelled' : 'Time ran out')
    case 'cutoff_tripped': return out(`${relay} cut off`, 'Maximum on-time reached', 'critical')
    case 'cutoff_rearmed': return out(`${relay} re-armed`)
    case 'config_applied': return out('Settings applied', data.rev ? `Revision ${data.rev}` : '')
    case 'time_trusted': return out('Clock is trusted again')
    case 'time_untrusted': return out('Clock is not trusted', 'Schedules are paused', 'warning')
    case 'device_online': return out('Device came online')
    case 'boot': return out('Device started', data.fw ? `Firmware ${data.fw}` : '')
    case 'alert_fired': return out(`Alert: ${data.rule}`, String(data.message ?? ''), 'warning')
    case 'alert_resolved': return out(`Resolved: ${data.rule}`)
    case 'notify_failed': return out('Notification could not be sent', String(data.target ?? ''), 'warning')
    default: return out(cap(type))
  }
}

export function summarize(tanks: TankView[]) {
  const reachable = tanks.filter((t) => t.status === 'online' || t.status === 'degraded')
  return {
    total: tanks.length,
    online: reachable.length,
    alerts: tanks.reduce((n, t) => n + (t.alerts?.length ?? 0), 0),
    // a stale "on" from a tank we cannot reach is not counted as running
    relaysOn: reachable.reduce((n, t) => n + Object.values(t.state?.relays ?? {}).filter((r) => r.on).length, 0),
  }
}

export function leftText(sec: number): string {
  if (sec < 60) return 'under a minute left'
  const min = Math.ceil(sec / 60), h = Math.floor(min / 60), m = min % 60
  return h ? `${h} h${m ? ` ${m} min` : ''} left` : `${m} min left`
}

export type Sample = { ts: number; water_temp: number | null; tds: number | null }
/** Polyline points in a 100x24 box, plus the range; null when there is too little to draw. */
export function trend(samples: Sample[], key: 'water_temp' | 'tds') {
  const s = samples.flatMap((x) => (x[key] == null ? [] : [{ ts: x.ts, v: x[key] }]))
  if (s.length < 2) return null
  const low = Math.min(...s.map((p) => p.v)), high = Math.max(...s.map((p) => p.v))
  const t0 = s[0].ts, span = s[s.length - 1].ts - t0 || 1, round = (n: number) => Math.round(n * 10) / 10
  const points = s.map((p) => `${round(((p.ts - t0) / span) * 100)},${round(high === low ? 12 : 23 - ((p.v - low) / (high - low)) * 22)}`).join(' ')
  return { points, low, high }
}
