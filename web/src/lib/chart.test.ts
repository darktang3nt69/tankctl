import { describe, expect, it } from 'vitest'
import { RANGES, chartModel } from './chart'

const s = (ts: number, water_temp: number | null, tds: number | null = null) => ({ ts, water_temp, tds })
const opt = { from: 0, to: 1000, step: 500, w: 300, h: 100 }

describe('chartModel', () => {
  it('needs two readings to draw anything', () => {
    expect(chartModel([], 'water_temp', opt)).toBeNull()
    expect(chartModel([s(0, 20)], 'water_temp', opt)).toBeNull()
    expect(chartModel([s(0, null), s(100, null)], 'water_temp', opt)).toBeNull()
  })
  it('puts time left to right across the whole range and high values at the top', () => {
    const m = chartModel([s(0, 20), s(1000, 30)], 'water_temp', opt)!
    expect(m.paths).toEqual(['M0,100 L300,0'])
    expect([m.low, m.high, m.avg, m.last]).toEqual([20, 30, 25, 30])
  })
  it('lifts the pen across a gap instead of drawing a false line through it', () => {
    const m = chartModel([s(0, 20), s(100, 21), s(800, 22), s(900, 23)], 'water_temp', { ...opt, step: 100 })!
    expect(m.paths).toHaveLength(2)
  })
  it('a flat line sits in the middle', () => {
    expect(chartModel([s(0, 25), s(500, 25)], 'water_temp', opt)!.paths).toEqual(['M0,50 L150,50'])
  })
  it('skips missing readings of that sensor only', () => {
    const m = chartModel([s(0, 20, 300), s(500, null, 310), s(1000, 30, 320)], 'tds', opt)!
    expect([m.low, m.high]).toEqual([300, 320])
  })
})

it('every range is longer than the last and keeps the chart to a few hundred points', () => {
  const secs = RANGES.map((r) => r.secs)
  expect(secs).toEqual([...secs].sort((a, b) => a - b))
  RANGES.forEach((r) => expect(r.secs / r.step).toBeLessThanOrEqual(400))
})
