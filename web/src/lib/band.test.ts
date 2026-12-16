import { describe, expect, it } from 'vitest'
import { bandAt, tempLimits } from './band'

describe('bandAt', () => {
  it('puts the safe range in the middle half of the scale', () => {
    expect(bandAt(25, 20, 30)).toEqual({ status: 'ok', from: 0.25, to: 0.75, marker: 0.5 })
  })
  it('flags too warm and too cold, and keeps the marker on the bar', () => {
    expect(bandAt(33, 20, 30)).toMatchObject({ status: 'high', marker: 0.9 })
    expect(bandAt(40, 20, 30)).toMatchObject({ status: 'high', marker: 1 })
    expect(bandAt(10, 20, 30)).toMatchObject({ status: 'low', marker: 0 })
  })
  it('a reading exactly on a limit is still in range', () => expect(bandAt(30, 20, 30)!.status).toBe('ok'))
  it('needs two sensible limits', () => {
    expect(bandAt(25, null, 30)).toBeNull()
    expect(bandAt(25, 30, 20)).toBeNull()
  })
})

describe('tempLimits', () => {
  const rule = (o: object) => ({ id: 1, name: 'Water temperature', type: 'temp_range', severity: 'warning', enabled: true, tank_id: null, params: {}, ...o })
  it('uses the built-in 20 to 30 when nothing is set', () => expect(tempLimits([rule({})], 'a')).toEqual({ min: 20, max: 30 }))
  it('uses the limits that were set', () => expect(tempLimits([rule({ params: { min_c: 22, max_c: 27 } })], 'a')).toEqual({ min: 22, max: 27 }))
  it('a rule for this tank wins over the general one', () =>
    expect(tempLimits([rule({}), rule({ id: 2, tank_id: 'a', params: { min_c: 24, max_c: 26 } })], 'a')).toEqual({ min: 24, max: 26 }))
  it('a switched-off rule or a cleared limit means no band', () => {
    expect(tempLimits([rule({ enabled: false })], 'a')).toBeNull()
    expect(tempLimits([rule({ params: { min_c: null } })], 'a')).toBeNull()
    expect(tempLimits([], 'a')).toBeNull()
  })
})
