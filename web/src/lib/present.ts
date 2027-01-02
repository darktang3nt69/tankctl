import { MEASURES, reading } from './water'
/** Words and groupings for the screens: machine values in, sentences out. */
import { hhmm, toUnit, unitLabel, type Prefs } from './prefs'
import { nextEdge, type Window } from './schedule'
import { connectivity, type TankView } from './status'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')

const REASON: Record<string, string> = {
  schedule: 'Following schedule', override: 'Switched manually', default: 'Normal setting', manual_hold: 'Held manually',
  fail_safe: 'Safe position (clock not set)', cutoff_latched: 'Switched off for safety', config_invalid: 'Safe mode (settings problem)',
}
export const reasonText = (r: string) => REASON[r] ?? (r ?? '').replaceAll('_', ' ')

/** Rule names in plain words. The stored name stays as it is; these match TITLES in hub/app/text.py, which the notifications use. */
const RULE: Record<string, string> = {
  'Cutoff tripped': 'Switched off for safety', 'Time untrusted': 'Tank clock not set', 'Config invalid': 'Settings problem',
  'Sensor invalid': 'Sensor not working', 'Connection fault': 'Cannot connect to the tank',
}
export const ruleName = (name: string) => RULE[name] ?? name

export type RelayKind = 'light' | 'pump' | 'air' | 'heater' | 'generic'
export const relayKind = (name: string): RelayKind =>
  /light|lamp/.test(name) ? 'light' : /pump|filter/.test(name) ? 'pump' : /co2|air/.test(name) ? 'air' : /heat/.test(name) ? 'heater' : 'generic'
/** Stopping these affects the animals, so ask first. */
export const disruptive = (name: string) => ['pump', 'air', 'heater'].includes(relayKind(name))

export function nextChangeText(ws: Window[] | null, sod: number, dow: number, clock: Prefs['clock'] = '24h'): string | null {
  const e = ws?.length ? nextEdge(ws, sod, dow) : null
  if (!e) return null
  const day = e.dayOffset === 0 ? '' : e.dayOffset === 1 ? 'tomorrow ' : `in ${e.dayOffset} days `
  return `Next: ${e.on ? 'on' : 'off'} ${day}at ${hhmm(e.at, clock)}`
}

export type EventTone = 'normal' | 'warning' | 'critical'
export const NOTE_KINDS: Record<string, string> = { water_test: 'Water test', water_change: 'Water change', feeding: 'Feeding', filter_clean: 'Filter cleaned', dosing: 'Dosing', maintenance: 'Maintenance done', other: 'Note' }
export function describeEvent({ type, data }: { type: string; data: Record<string, any> }): { title: string; detail: string; tone: EventTone } {
  const relay = data.relay ? cap(String(data.relay)) : 'Relay'
  const out = (title: string, detail = '', tone: EventTone = 'normal') => ({ title, detail, tone })
  switch (type) {
    case 'relay_changed': return out(`${relay} turned ${data.on ? 'on' : 'off'}`, reasonText(String(data.reason)))
    case 'override_started': return out(`${relay} switched ${data.state} manually`)
    case 'override_ended': return out(`${relay} back on its usual setting`, data.reason === 'cancelled' ? 'You cancelled the manual switch' : 'The manual time ran out')
    case 'cutoff_tripped': return out(`${relay} switched off for safety`, 'It reached its auto-off time', 'critical')
    case 'cutoff_rearmed': return out(`${relay} re-enabled`)
    case 'config_applied': return out('Settings applied', data.rev ? `Revision ${data.rev}` : '')
    case 'time_trusted': return out('Tank clock is set')
    case 'time_untrusted': return out('Tank clock not set', 'Timers are paused', 'warning')
    case 'wifi_connected': return out('Wi-Fi connected')
    case 'wifi_lost': return data.restarted ? out('Restarted itself after losing Wi-Fi', `Offline for ${Math.round(Number(data.down_s) / 60)} min (reason ${data.reason})`, 'warning') : out('Wi-Fi lost', data.reason ? `Reason ${data.reason}` : '', 'warning')
    case 'device_online': return out('Device came online')
    case 'boot': return out('Device started', data.fw ? `Firmware ${data.fw}` : '')
    case 'alert_fired': return out(`Alert: ${ruleName(String(data.rule))}`, String(data.message ?? ''), 'warning')
    case 'alert_resolved': return out(`Resolved: ${ruleName(String(data.rule))}`)
    case 'notify_failed': return out('Notification could not be sent', String(data.target ?? ''), 'warning')
    case 'address_changed': return out('Device moved to a new address', String(data.to ?? ''))
    case 'care_started': return out(data.kind === 'feed' ? 'Feeding started' : 'Maintenance started', (data.relays as string[] | undefined)?.length ? `${(data.relays as string[]).join(' and ')} off for ${data.minutes} min` : 'Nothing needed switching off')
    case 'ota_started': return out(data.rollback ? 'Firmware rollback started' : 'Firmware update started', String(data.version ?? ''))
    case 'fed': return out('Food dispensed', `${data.portions ?? 1} portion${data.portions === 1 ? '' : 's'}`)
    case 'ota_ack': return out('Tank acknowledged the update', String(data.version ?? ''))
    case 'ota_confirmed': return out('Update confirmed', String(data.version ?? ''))
    case 'ota_failed': return out('Update failed', `${data.version ?? ''}: ${data.reason ?? ''}`, 'critical')
    case 'ota_applied': return out('Firmware installed', String(data.version ?? ''))
    case 'ota_rolled_back': return out('Firmware rolled back by itself', 'The new version failed its self-check', 'critical')
    case 'feed_missed': return out('Feeding missed', String(data.reason ?? ''), 'warning')
    case 'maintenance_due': return out('Maintenance is due', '', 'warning')
    case 'note': return out(NOTE_KINDS[String(data.kind)] ?? 'Note', [...MEASURES.filter((m) => typeof data[m] === 'number').map((m) => reading(m, data[m])), String(data.text ?? '')].filter(Boolean).join(', '))
    default: return out(cap(type))
  }
}

/** One sentence answering "is everything OK?" for the top of the overview. */
export function verdict(all: TankView[], nowSec: number, unit: Prefs['unit'] = 'C'): { tone: 'ok' | 'warn' | 'bad'; text: string; to?: string } | null {
  if (all.length === 0) return null
  const tanks = all.filter((t) => !t.cached || t.alerts?.length)         // a saved tank is only known by its alerts until it is heard from
  if (!tanks.length) return { tone: 'warn', text: 'Reconnecting to the hub…' }
  const bad = tanks.filter((t) => t.alerts?.length || connectivity(t, nowSec).tone === 'bad')
  const warn = tanks.filter((t) => !bad.includes(t) && (connectivity(t, nowSec).tone !== 'ok' || connectivity(t, nowSec).stale))
  const problems = [...bad, ...warn]
  if (problems.length === 0) {
    const temp = tanks[0].state?.sensors?.water_temp
    return { tone: 'ok', text: tanks.length > 1 ? `All ${tanks.length} tanks are running normally.` : temp?.valid && temp.value != null ? `All good. ${tanks[0].name} is ${toUnit(temp.value, unit).toFixed(1)} ${unitLabel(unit)}.` : `All good. ${tanks[0].name} is running normally.` }
  }
  const anyAlert = tanks.some((t) => t.alerts?.length)
  if (problems.length > 1) {
    const who = problems.length <= 3 ? new Intl.ListFormat('en-GB').format(problems.map((t) => t.name)) : `${problems.length} of ${all.length} tanks`
    return { tone: bad.length ? 'bad' : 'warn', text: `${who} need attention.`, ...(anyAlert && { to: '/alerts' }) }
  }
  const t = problems[0], c = connectivity(t, nowSec)
  if (t.alerts?.length) return { tone: 'bad', text: `${t.name}: ${t.alerts[0].message}`, to: '/alerts' }
  const why = c.tone === 'ok' ? 'is showing old readings' : c.tone === 'pending' ? 'is still connecting' : `is ${c.label.toLowerCase()}${c.detail ? ` (${c.detail})` : ''}`
  return { tone: c.tone === 'bad' ? 'bad' : 'warn', text: `${t.name} ${why}.`, to: `/tanks/${t.id}` }
}

export function leftText(sec: number): string {
  if (sec < 60) return 'under a minute left'
  const min = Math.ceil(sec / 60), h = Math.floor(min / 60), m = min % 60
  return h ? `${h} h${m ? ` ${m} min` : ''} left` : `${m} min left`
}

export type Sample = { ts: number; water_temp: number | null; tds: number | null }
/** Polyline points in a 100x24 box, plus the range; null when there is too little to draw. */
export function trend(samples: Sample[], key: 'water_temp' | 'tds', conv: (n: number) => number = (n) => n) {
  const s = samples.flatMap((x) => (x[key] == null ? [] : [{ ts: x.ts, v: conv(x[key] as number) }]))
  if (s.length < 2) return null
  const low = Math.min(...s.map((p) => p.v)), high = Math.max(...s.map((p) => p.v))
  const t0 = s[0].ts, span = s[s.length - 1].ts - t0 || 1, round = (n: number) => Math.round(n * 10) / 10
  const points = s.map((p) => `${round(((p.ts - t0) / span) * 100)},${round(high === low ? 12 : 23 - ((p.v - low) / (high - low)) * 22)}`).join(' ')
  return { points, low, high }
}

const NEEDS: Record<string, string[]> = { temp_range: ['water_temp'], tds_range: ['tds'], sensor_invalid: ['water_temp', 'tds'] }
/** Alert rules some tank can actually trigger. A tank that has not reported yet counts as able to. */
export function usefulRules<R extends { type: string }>(rules: R[], tanks: { state?: { sensors?: object } | null }[]) {
  return rules.filter((r) => !NEEDS[r.type] || !tanks.length || tanks.some((t) => !t.state?.sensors || NEEDS[r.type].some((k) => k in t.state!.sensors!)))
}
