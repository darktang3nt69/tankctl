import { describe, expect, it } from 'vitest'
import { daySegments, longestOnMin, relayProblems, type RelayDoc } from './edit'

const w = (on: string, off: string, days = 127) => ({ on, off, days })
const relay = (over: Partial<RelayDoc> = {}): RelayDoc => ({ name: 'light', kind: 'light', default_state: 'off', ceiling_s: 57600, mode: 'auto', schedule: { windows: [w('09:00', '21:00')] }, ...over })

describe('daySegments (minutes on, per day; Mon = 0)', () => {
  it('plain window', () => expect(daySegments([w('09:00', '21:00')], 0)).toEqual([[540, 1260]]))
  it('overnight window carries into the next day', () => {
    expect(daySegments([w('22:00', '02:00', 1)], 0)).toEqual([[1320, 1440]])
    expect(daySegments([w('22:00', '02:00', 1)], 1)).toEqual([[0, 120]])
  })
  it('overlaps merge', () => expect(daySegments([w('08:00', '10:00'), w('09:00', '12:00')], 3)).toEqual([[480, 720]]))
})

describe('longestOnMin', () => {
  it('one window', () => expect(longestOnMin([w('09:00', '21:00')])).toBe(720))
  it('back-to-back windows count as one run', () => expect(longestOnMin([w('08:00', '12:00'), w('12:00', '18:00')])).toBe(600))
  it('across midnight and the week boundary', () => expect(longestOnMin([w('20:00', '23:59', 64), w('23:59', '04:00', 64)])).toBe(480))
  it('never off', () => expect(longestOnMin([w('00:00', '12:00'), w('12:00', '00:00')])).toBe(Infinity))
})

describe('relayProblems', () => {
  it('a good relay has none', () => expect(relayProblems(relay())).toEqual([]))
  it('same on and off time', () => expect(relayProblems(relay({ schedule: { windows: [w('09:00', '09:00')] } }))).toContain('Window 1: on and off times are the same.'))
  it('no days', () => expect(relayProblems(relay({ schedule: { windows: [w('09:00', '10:00', 0)] } }))).toContain('Window 1: pick at least one day.'))
  it('limit above the hard maximum', () => expect(relayProblems(relay({ kind: 'co2', ceiling_s: 9 * 3600, schedule: null }))).toContain('Safety limit must be 8 h or less.'))
  it('limit required', () => expect(relayProblems(relay({ ceiling_s: null }))).toContain('A safety limit is required for this relay.'))
  it('pump may run without a limit', () => expect(relayProblems(relay({ kind: 'pump', ceiling_s: null, schedule: null }))).toEqual([]))
  it('schedule longer than the limit would trip the cutoff', () => expect(relayProblems(relay({ ceiling_s: 3600 }))).toContain('The schedule keeps this on for 12 h, longer than the 1 h safety limit, so the device would cut it off.'))
})
