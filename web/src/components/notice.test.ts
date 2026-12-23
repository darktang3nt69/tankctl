import { describe, expect, it } from 'vitest'
import { ruleNotice, settingsNotice } from './notice'

const targets = [{ id: 1, name: 'Phone' }, { id: 2, name: 'Discord' }]
const say = (b: Parameters<typeof settingsNotice>[0], clock: '12h' | '24h' = '24h') => settingsNotice(b, 'Pond', clock, targets)

describe('settingsNotice names the setting, its new value and the tank', () => {
  it('quiet hours', () => {
    expect(say({ quiet: { enabled: true, start: '22:00', end: '07:00' } })).toEqual(['Quiet hours on, 22:00 to 07:00', 'Pond: only critical alerts are sent then.', undefined])
    expect(say({ quiet: { enabled: true, start: '22:00', end: '07:00' } }, '12h')[0]).toBe('Quiet hours on, 10:00 pm to 7:00 am')
    expect(say({ quiet: { enabled: false, start: '22:00', end: '07:00' } })).toEqual(['Quiet hours off', 'Pond: alerts are sent at any time.', undefined])
  })
  it('reminders', () => {
    expect(say({ remind_after_min: 10 })).toEqual(['Reminders every 10 minutes', 'Pond: repeated while an alert stays open.', undefined])
    expect(say({ remind_after_min: 0 })).toEqual(['Reminders off', 'Pond: each alert is sent once.', 'off'])
  })
  it('where alerts go', () => {
    expect(say({ notify_targets: [2] })).toEqual(['Alerts go to Discord', 'Pond: no other destination is used.', undefined])
    expect(say({ notify_targets: [1, 2] })[0]).toBe('Alerts go to Phone and Discord')
    expect(say({ notify_targets: [] })).toEqual(['Alerts are sent to no one', 'Pond: they still show in the app.', 'off'])
    expect(say({ notify_targets: null })).toEqual(['Alerts go to all destinations', 'Pond: new destinations are included too.', undefined])
  })
  it('a pause', () => {
    expect(say({ snooze_hours: 1 })).toEqual(['Alerts paused for 1 hour', 'Pond: they still show in the app.', 'off'])
    expect(say({ snooze_hours: 72 })[0]).toBe('Alerts paused for 3 days')
    expect(say({ snooze_hours: 0 })).toEqual(['Alerts are on again', 'Pond: the pause is cancelled.', undefined])
  })
  it('how long readings are kept', () => {
    expect(say({ retention_days: 90 })).toEqual(['Readings kept for 90 days', 'Pond: older ones are deleted overnight.', undefined])
    expect(say({ retention_days: 0 })).toEqual(['All readings are kept', 'Pond: nothing is deleted.', undefined])
  })
  it('back to the global setting', () => expect(say({ quiet: null })).toEqual(['Quiet hours use the global setting', 'Pond: its own setting is removed.', undefined]))
})

describe('ruleNotice', () => {
  const r = { type: 'temp_range', name: 'Water temperature', params: { min_c: 20, max_c: 32, for_s: 30 } }
  it('limits, in the chosen unit', () => {
    expect(ruleNotice(r, 'limits', 'Pond', 'C')).toEqual(['Limits changed: Water temperature', 'Pond: 20–32 °C · alerts after 30 s', undefined])
    expect(ruleNotice(r, 'limits', 'Pond', 'F')[1]).toBe('Pond: 68–89.6 °F · alerts after 30 s')
  })
  it('on says what you will be told about', () => {
    expect(ruleNotice(r, 'on', 'Pond', 'C')).toEqual(['Alert on: Water temperature', 'Pond: you will be told if the water is too cold or too warm (20–32 °C · alerts after 30 s).', undefined])
  })
  it('off says what you will miss, and is marked as off', () => {
    expect(ruleNotice(r, 'off', 'Pond', 'C')).toEqual(['Alert off: Water temperature', 'Pond: no message, and no warning in the app, if the water is too cold or too warm.', 'off'])
  })
  it('a safety alert that is off does not switch the safety off', () => {
    const [title, detail] = ruleNotice({ type: 'cutoff_tripped', name: 'Cutoff tripped', params: {} }, 'off', 'Pond', 'C')
    expect(title).toBe('Alert off: Switched off for safety'); expect(detail).toContain('The tank still protects itself.')
  })
  it('says when it matches the global setting again', () => {
    expect(ruleNotice(r, 'on', 'Pond', 'C', true)[1]).toContain('Same as the global setting again.')
    expect(ruleNotice(r, 'global', 'Pond', 'C')[0]).toBe('Back to the global setting: Water temperature')
  })
})
