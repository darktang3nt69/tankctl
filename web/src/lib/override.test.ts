import { describe, expect, it } from 'vitest'
import { PRESETS, ttlFor, expiryText } from './override'
import type { Window } from './schedule'

const light: Window[] = [{ on: '14:00', off: '20:00', days: 127 }]
const sod = (h: number, m = 0) => h * 3600 + m * 60

describe('ttlFor', () => {
  it('fixed presets in seconds', () => { expect(ttlFor('15m', light, sod(10), 2)).toBe(900); expect(ttlFor('4h', light, sod(10), 2)).toBe(14400) })
  it('until next edge = seconds to it (min 1 s, capped at 24 h)', () => {
    expect(ttlFor('edge', light, sod(13), 2)).toBe(3600)
    expect(ttlFor('edge', [], sod(13), 2)).toBe(86400)
  })
  it('preset list is the documented one', () => expect(PRESETS.map((p) => p.key)).toEqual(['15m', '1h', '4h', 'edge']))
})

describe('expiryText: what happens when the override ends (07 §1.3 #2)', () => {
  it('returns to schedule: ON until next off edge', () => expect(expiryText(light, 'off', sod(13), 2, 3 * 3600)).toBe('then returns to schedule: ON until 20:00'))
  it('returns to schedule: OFF, next ON', () => expect(expiryText(light, 'off', sod(9), 2, 15 * 60)).toBe('then returns to schedule: OFF, next ON at 14:00'))
  it('follows the 12 hour clock setting', () => expect(expiryText(light, 'off', sod(9), 2, 15 * 60, '12h')).toBe('then returns to schedule: OFF, next ON at 2:00 pm'))
  it('next-day edge is spelled out', () => expect(expiryText(light, 'off', sod(21), 2, 3600)).toBe('then returns to schedule: OFF, next ON tomorrow at 14:00'))
  it('no schedule falls back to the relay default', () => {
    expect(expiryText(null, 'on', sod(9), 2, 3600)).toBe('then returns to its default: ON')
    expect(expiryText(null, 'off', sod(9), 2, 3600)).toBe('then returns to its default: OFF')
  })
})
