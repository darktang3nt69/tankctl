import { describe, expect, it } from 'vitest'
import { tempLimits } from './band'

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
