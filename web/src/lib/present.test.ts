import { describe, expect, it } from 'vitest'
import { describeEvent, nextChangeText, reasonText, relayKind, summarize } from './present'

const light = [{ on: '14:00', off: '20:00', days: 127 }]

describe('reasonText', () => {
  it('says why in plain words', () => {
    expect(reasonText('schedule')).toBe('Following schedule')
    expect(reasonText('override')).toBe('Manual override')
    expect(reasonText('cutoff_latched')).toBe('Cut off for safety')
    expect(reasonText('fail_safe')).toBe('Fail-safe (clock untrusted)')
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
    expect(ev('relay_changed', { relay: 'light', on: true, reason: 'override' })).toEqual({ title: 'Light turned on', detail: 'Manual override', tone: 'normal' })
    expect(ev('override_ended', { relay: 'pump', reason: 'expired' })).toEqual({ title: 'Pump override ended', detail: 'Time ran out', tone: 'normal' })
    expect(ev('cutoff_tripped', { relay: 'light' })).toMatchObject({ title: 'Light cut off', tone: 'critical' })
    expect(ev('time_untrusted')).toMatchObject({ tone: 'warning' })
    expect(ev('config_applied', { rev: 3, hash: 'abc' })).toEqual({ title: 'Settings applied', detail: 'Revision 3', tone: 'normal' })
    expect(ev('alert_fired', { rule: 'Water temperature', message: 'water_temp 33.0C outside 20-30' })).toEqual({ title: 'Alert: Water temperature', detail: 'water_temp 33.0C outside 20-30', tone: 'warning' })
  })
  it('unknown types stay readable', () => expect(ev('boot_loop')).toEqual({ title: 'Boot loop', detail: '', tone: 'normal' }))
})

describe('summarize', () => {
  it('counts tanks, problems and running relays', () => {
    const t = (status: string, alerts: number, ons: boolean[]) => ({ id: status, name: status, status, last_seen: 0, drift: null, alerts: Array(alerts).fill({}), state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: Object.fromEntries(ons.map((on, i) => [`r${i}`, { on, reason: 'schedule', latched: false }])) } })
    expect(summarize([t('online', 0, [true, false]), t('offline', 2, [true])])).toEqual({ total: 2, online: 1, alerts: 2, relaysOn: 1 })
  })
})
