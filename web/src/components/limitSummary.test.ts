import { describe, expect, it } from 'vitest'
import { limitSummary } from './alerts'

describe('limitSummary', () => {
  it('a temperature range and how long it waits', () => expect(limitSummary('temp_range', { min_c: 20, max_c: 30, for_s: 30 }, 'C')).toBe('20–30 °C · alerts after 30 s'))
  it('in Fahrenheit when that is the unit', () => expect(limitSummary('temp_range', { min_c: 20, max_c: 30, for_s: 30 }, 'F')).toBe('68–86 °F · alerts after 30 s'))
  it('one-sided and missing limits', () => {
    expect(limitSummary('temp_range', { min_c: null, max_c: 30, for_s: 0 }, 'C')).toBe('above 30 °C · alerts at once')
    expect(limitSummary('temp_range', { min_c: 20, max_c: null, for_s: 30 }, 'C')).toBe('below 20 °C · alerts after 30 s')
    expect(limitSummary('temp_range', { min_c: null, max_c: null, for_s: 30 }, 'C')).toBe('no limits set · alerts after 30 s')
  })
  it('tds and wifi', () => {
    expect(limitSummary('tds_range', { min: 100, max: 400, for_s: 60 }, 'C')).toBe('100–400 ppm · alerts after 60 s')
    expect(limitSummary('wifi_weak', { rssi: -80, for_s: 300 }, 'C')).toBe('weaker than -80 dBm · alerts after 300 s')
  })
  it('a rule with no limits just says when it alerts', () => {
    expect(limitSummary('device_offline', { for_s: 60 }, 'C')).toBe('alerts after 60 s')
    expect(limitSummary('connection_fault', { for_s: 0 }, 'C')).toBe('alerts at once')
  })
})
