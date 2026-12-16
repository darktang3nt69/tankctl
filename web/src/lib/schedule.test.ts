import { describe, expect, it } from 'vitest'
import { isActive, nextEdge, minutes, tankNow, type Window } from './schedule'

const w = (on: string, off: string, days = 127): Window => ({ on, off, days })
const sod = (h: number, m = 0, s = 0) => h * 3600 + m * 60 + s

describe('isActive (mirrors core schedule_active)', () => {
  it('plain window, end exclusive', () => {
    const s = [w('14:00', '20:00')]
    expect(isActive(s, sod(13, 59, 59), 2)).toBe(false)
    expect(isActive(s, sod(14), 2)).toBe(true)
    expect(isActive(s, sod(19, 59, 59), 2)).toBe(true)
    expect(isActive(s, sod(20), 2)).toBe(false)
  })
  it('day mask bit0=Mon..bit6=Sun', () => {
    const s = [w('14:00', '20:00', 0b0000001)]                       // Monday only
    expect(isActive(s, sod(15), 0)).toBe(true)
    expect(isActive(s, sod(15), 1)).toBe(false)
  })
  it('overnight window: head on start day, tail on the next', () => {
    const s = [w('22:00', '02:00', 0b0000001)]                       // starts Monday
    expect(isActive(s, sod(23), 0)).toBe(true)
    expect(isActive(s, sod(1), 1)).toBe(true)                        // Tuesday 01:00 = tail of Monday's window
    expect(isActive(s, sod(1), 0)).toBe(false)                       // Monday 01:00 is not (Sunday not in mask)
    expect(isActive(s, sod(23), 1)).toBe(false)
  })
  it('windows OR together; empty never active', () => {
    expect(isActive([w('01:00', '02:00'), w('05:00', '06:00')], sod(5, 30), 3)).toBe(true)
    expect(isActive([], sod(5), 3)).toBe(false)
  })
})

describe('nextEdge', () => {
  it('finds the on edge before a window', () => {
    expect(nextEdge([w('14:00', '20:00')], sod(13, 30), 2)).toEqual({ on: true, at: '14:00', inMin: 30, dayOffset: 0 })
  })
  it('finds the off edge inside a window', () => {
    expect(nextEdge([w('14:00', '20:00')], sod(15), 2)).toEqual({ on: false, at: '20:00', inMin: 300, dayOffset: 0 })
  })
  it('rolls into tomorrow', () => {
    expect(nextEdge([w('14:00', '20:00')], sod(21), 2)).toEqual({ on: true, at: '14:00', inMin: 17 * 60, dayOffset: 1 })
  })
  it('skips days not in the mask', () => {
    const e = nextEdge([w('14:00', '20:00', 0b0000001)], sod(21), 0)  // Monday evening, next Monday
    expect(e).toEqual({ on: true, at: '14:00', inMin: 7 * 1440 - 7 * 60, dayOffset: 7 })
  })
  it('null when there is no edge within a week', () => {
    expect(nextEdge([], sod(1), 0)).toBeNull()
    expect(nextEdge([w('00:00', '23:59')], sod(1), 0)?.on).toBe(false)  // 24h-ish window still has an off edge at 23:59
  })
})

describe('minutes', () => { it('parses HH:MM', () => expect(minutes('14:05')).toBe(845)) })

describe('tankNow', () => {
  it('converts wall-clock now into the tank timezone given by the device local string', () => {
    expect(tankNow('2026-12-16T13:59:00+05:30', Date.parse('2026-12-16T09:00:00Z'))).toEqual({ sod: 14 * 3600 + 30 * 60, dow: 2 })   // Wednesday
  })
  it('handles negative offsets crossing midnight', () => {
    expect(tankNow('2026-12-15T22:00:00-03:00', Date.parse('2026-12-16T01:30:00Z'))).toEqual({ sod: 22 * 3600 + 30 * 60, dow: 1 })
  })
})
