import { beforeEach, describe, expect, it } from 'vitest'
import { hhmm, loadPrefs, savePrefs, toUnit, unitLabel } from './prefs'

beforeEach(() => localStorage.clear())

describe('temperature unit', () => {
  it('converts only for Fahrenheit', () => { expect(toUnit(25, 'C')).toBe(25); expect(toUnit(25, 'F')).toBe(77); expect(toUnit(0, 'F')).toBe(32) })
  it('labels', () => { expect(unitLabel('C')).toBe('°C'); expect(unitLabel('F')).toBe('°F') })
})

describe('clock', () => {
  it('24 hour stays as it is', () => expect(hhmm('21:00', '24h')).toBe('21:00'))
  it('12 hour', () => {
    expect(hhmm('21:00', '12h')).toBe('9:00 pm'); expect(hhmm('00:05', '12h')).toBe('12:05 am'); expect(hhmm('12:30', '12h')).toBe('12:30 pm'); expect(hhmm('07:00', '12h')).toBe('7:00 am')
  })
})

describe('stored preferences', () => {
  it('default to Celsius and 24 hour', () => expect(loadPrefs()).toEqual({ unit: 'C', clock: '24h', motion: 'full' }))
  it('round trip', () => { savePrefs({ unit: 'F', clock: '12h', motion: 'full' }); expect(loadPrefs()).toEqual({ unit: 'F', clock: '12h', motion: 'full' }) })
  it('ignore junk', () => { localStorage.setItem('tankctl-prefs', '{"unit":"K","clock":5}'); expect(loadPrefs()).toEqual({ unit: 'C', clock: '24h', motion: 'full' }); localStorage.setItem('tankctl-prefs', 'not json'); expect(loadPrefs()).toEqual({ unit: 'C', clock: '24h', motion: 'full' }) })
})
