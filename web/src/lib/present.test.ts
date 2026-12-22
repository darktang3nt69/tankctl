import { describe, expect, it } from 'vitest'
import { describeEvent, leftText, nextChangeText, reasonText, relayKind, ruleName, trend, verdict, usefulRules } from './present'
import type { TankView } from './status'
import hubText from '../../../hub/app/text.py?raw'

const light = [{ on: '14:00', off: '20:00', days: 127 }]

describe('reasonText', () => {
  it('says why in plain words', () => {
    expect(reasonText('schedule')).toBe('Following schedule')
    expect(reasonText('override')).toBe('Switched manually')
    expect(reasonText('cutoff_latched')).toBe('Switched off for safety')
    expect(reasonText('default')).toBe('Normal setting')
    expect(reasonText('fail_safe')).toBe('Safe position (clock not set)')
    expect(reasonText('something_new')).toBe('something new')
  })
})

describe('relayKind picks an icon family from the relay name', () => {
  it.each([['light', 'light'], ['main_light', 'light'], ['pump', 'pump'], ['co2', 'air'], ['air_stone', 'air'], ['heater', 'heater'], ['aux1', 'generic']])('%s -> %s', (n, k) => expect(relayKind(n)).toBe(k))
})

describe('nextChangeText', () => {
  it('before the window', () => expect(nextChangeText(light, 13 * 3600, 2)).toBe('Next: on at 14:00'))
  it('inside the window', () => expect(nextChangeText(light, 15 * 3600, 2)).toBe('Next: off at 20:00'))
  it('tomorrow', () => expect(nextChangeText(light, 21 * 3600, 2)).toBe('Next: on tomorrow at 14:00'))
  it('no schedule -> null', () => expect(nextChangeText(null, 0, 0)).toBeNull())
})

describe('describeEvent', () => {
  const ev = (type: string, data = {}) => describeEvent({ type, data })
  it('reads as a sentence', () => {
    expect(ev('relay_changed', { relay: 'light', on: true, reason: 'override' })).toEqual({ title: 'Light turned on', detail: 'Switched manually', tone: 'normal' })
    expect(ev('override_ended', { relay: 'pump', reason: 'expired' })).toEqual({ title: 'Pump back on its usual setting', detail: 'The manual time ran out', tone: 'normal' })
    expect(ev('cutoff_tripped', { relay: 'light' })).toMatchObject({ title: 'Light switched off for safety', detail: 'It reached its auto-off time', tone: 'critical' })
    expect(ev('time_untrusted')).toMatchObject({ tone: 'warning' })
    expect(ev('config_applied', { rev: 3, hash: 'abc' })).toEqual({ title: 'Settings applied', detail: 'Revision 3', tone: 'normal' })
    expect(ev('alert_fired', { rule: 'Water temperature', message: 'Water temperature is 33.0 °C, above the 30 °C limit' })).toEqual({ title: 'Alert: Water temperature', detail: 'Water temperature is 33.0 °C, above the 30 °C limit', tone: 'warning' })
  })
  it('unknown types stay readable', () => expect(ev('boot_loop')).toEqual({ title: 'Boot loop', detail: '', tone: 'normal' }))
})

const tank = (o: Partial<TankView> & { temp?: number } = {}): TankView => ({
  id: 'a', name: 'Living room', status: 'online', last_seen: 1000, drift: null, alerts: [],
  state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: {}, sensors: { water_temp: { value: o.temp ?? 25, valid: true } } } as TankView['state'], ...o,
})
const alert = { rule: { id: 1, name: 'Water temperature', severity: 'warning' }, subject: '', message: 'Water temperature is 33.0 °C, above the 30 °C limit' }

describe('verdict', () => {
  it('says nothing when there are no tanks', () => expect(verdict([], 1000)).toBeNull())
  it('one healthy tank: all good, with its temperature', () => expect(verdict([tank()], 1010)).toEqual({ tone: 'ok', text: 'All good. Living room is 25.0 °C.' }))
  it('several healthy tanks', () => expect(verdict([tank(), tank({ id: 'b' })], 1010)).toEqual({ tone: 'ok', text: 'All 2 tanks are running normally.' }))
  it('a firing alert leads, and links to the alerts page', () =>
    expect(verdict([tank({ alerts: [alert] })], 1010)).toEqual({ tone: 'bad', text: 'Living room: Water temperature is 33.0 °C, above the 30 °C limit', to: '/alerts' }))
  it('an unreachable tank says since when', () =>
    expect(verdict([tank({ status: 'offline', last_seen: 1000 })], 1000 + 300)).toEqual({ tone: 'warn', text: 'Living room is offline (last seen 5 min ago).', to: '/tanks/a' }))
  it('a tank the hub is still reaching for is not "pending"', () => expect(verdict([tank({ status: 'connecting' })], 1010)!.text).toBe('Living room is still connecting.'))
  it('saved readings shown while connecting are not a problem with the tanks', () => expect(verdict([tank({ cached: true }), tank({ id: 'b', cached: true })], 1010)).toEqual({ tone: 'warn', text: 'Reconnecting to the hub…' }))
  it('a saved alert is still named while connecting, so the banner does not change twice', () => expect(verdict([tank({ cached: true }), tank({ id: 'b', name: 'Reef', cached: true, alerts: [alert] })], 1010)).toMatchObject({ tone: 'bad', text: 'Reef: Water temperature is 33.0 °C, above the 30 °C limit' }))
  it('old readings are not called good', () => expect(verdict([tank()], 1000 + 600)!.tone).toBe('warn'))
  it('one of several tanks has a problem: names the tank and the problem', () => {
    expect(verdict([tank({ id: 'b' }), tank({ alerts: [alert] }), tank({ id: 'c' })], 1010)).toEqual({ tone: 'bad', text: 'Living room: Water temperature is 33.0 °C, above the 30 °C limit', to: '/alerts' })
    expect(verdict([tank({ id: 'b', last_seen: 1300 }), tank({ status: 'offline', name: 'Reef' })], 1300)).toMatchObject({ text: 'Reef is offline (last seen 5 min ago).', to: '/tanks/a' })
  })
  it('names up to three tanks, then counts', () => {
    const bad = (id: string, name: string) => tank({ id, name, alerts: [alert] })
    expect(verdict([bad('a', 'Reef'), bad('b', 'Pond'), tank({ id: 'c' })], 1010)).toEqual({ tone: 'bad', text: 'Reef and Pond need attention.', to: '/alerts' })
    expect(verdict([bad('a', 'Reef'), bad('b', 'Pond'), bad('c', 'Nano'), bad('d', 'Tub'), tank({ id: 'e' })], 1010)).toMatchObject({ text: '4 of 5 tanks need attention.' })
  })
})

describe('leftText', () => {
  it.each([[30, 'under a minute left'], [59 * 60, '59 min left'], [3600, '1 h left'], [3 * 3600 + 59 * 60, '3 h 59 min left']])('%i s -> %s', (s, t) => expect(leftText(s)).toBe(t))
})

describe('trend (points for a 100x24 sparkline)', () => {
  const s = (ts: number, v: number | null) => ({ ts, water_temp: v, tds: null })
  it('scales to the box and reports the range', () => expect(trend([s(0, 24), s(50, null), s(100, 26)], 'water_temp')).toEqual({ points: '0,23 100,1', low: 24, high: 26 }))
  it('a flat line sits in the middle', () => expect(trend([s(0, 25), s(10, 25)], 'water_temp')?.points).toBe('0,12 100,12'))
  it('needs two readings', () => expect(trend([s(0, 25)], 'water_temp')).toBeNull())
})

describe('display preferences', () => {
  it('verdict shows Fahrenheit when asked', () => expect(verdict([tank()], 1010, 'F')).toEqual({ tone: 'ok', text: 'All good. Living room is 77.0 °F.' }))
  it('next change in 12 hour clock', () => expect(nextChangeText(light, 13 * 3600, 2, '12h')).toBe('Next: on at 2:00 pm'))
  it('trend converts its numbers', () => expect(trend([{ ts: 0, water_temp: 20, tds: 1 }, { ts: 60, water_temp: 30, tds: 1 }], 'water_temp', (c) => c * 2)).toMatchObject({ low: 40, high: 60 }))
})

describe('describeEvent: notes', () => {
  it('names the kind of note and shows its text', () => expect(describeEvent({ type: 'note', data: { kind: 'water_change', text: '30%' } })).toEqual({ title: 'Water change', detail: '30%', tone: 'normal' }))
})

describe('describeEvent: address change', () => {
  it('says where the device moved', () => expect(describeEvent({ type: 'address_changed', data: { from: 'http://a', to: 'http://b' } })).toEqual({ title: 'Device moved to a new address', detail: 'http://b', tone: 'normal' }))
})

describe('alert rules worth showing', () => {
  const rules = [{ type: 'temp_range' }, { type: 'tds_range' }, { type: 'sensor_invalid' }, { type: 'device_offline' }]
  it('drops the ones no tank has a sensor for', () => {
    expect(usefulRules(rules, [{ state: { sensors: {} } }]).map((r) => r.type)).toEqual(['device_offline'])
    expect(usefulRules(rules, [{ state: { sensors: {} } }, { state: { sensors: { water_temp: {} } } }]).map((r) => r.type)).toEqual(['temp_range', 'sensor_invalid', 'device_offline'])
  })
  it('keeps everything while a tank has not said what it has', () => {
    expect(usefulRules(rules, [{ state: null }])).toHaveLength(4)
    expect(usefulRules(rules, [])).toHaveLength(4)
  })
})

describe('ruleName', () => {
  it('uses the words the notifications use (hub/app/text.py)', () => {
    const py = hubText.match(/TITLES = \{([^}]*)\}/)![1]
    const titles = [...py.matchAll(/"([^"]+)": "([^"]+)"/g)]
    expect(titles.length).toBeGreaterThan(0)
    for (const [, from, to] of titles) expect(ruleName(from)).toBe(to)
  })
  it('leaves other names alone, and is used in the activity list', () => {
    expect(ruleName('Tank offline')).toBe('Tank offline')
    expect(describeEvent({ type: 'alert_fired', data: { rule: 'Cutoff tripped' } }).title).toBe('Alert: Switched off for safety')
  })
})
