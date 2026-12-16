import { describe, expect, it } from 'vitest'
import { RANGES, chartModel, customRange, pickPoint, toCsv, whenLabel } from './chart'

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

describe('pickPoint', () => {
  const m = chartModel([s(0, 20), s(500, 25), s(1000, 30)], 'water_temp', opt)!
  it('exposes each reading with its place in the box', () => expect(m.points.map((p) => [p.ts, p.v, p.x, p.y])).toEqual([[0, 20, 0, 100], [500, 25, 150, 50], [1000, 30, 300, 0]]))
  it('finds the reading nearest to a horizontal position', () => {
    expect(pickPoint(m.points, 10)!.ts).toBe(0)
    expect(pickPoint(m.points, 140)!.ts).toBe(500)
    expect(pickPoint(m.points, 999)!.ts).toBe(1000)
  })
  it('has nothing to pick without points', () => expect(pickPoint([], 5)).toBeNull())
})

describe('whenLabel', () => {
  const t = Date.UTC(2026, 11, 14, 14, 35) / 1000
  it('shows only the clock for a day, and the date too for longer ranges', () => {
    expect(whenLabel(t, 86_400, 'UTC', '24h', 'en-GB')).toBe('14:35')
    expect(whenLabel(t, 604_800, 'UTC', '24h', 'en-GB')).toMatch(/14 Dec.*14:35|Dec 14.*14:35/)
  })
})

describe('whenLabel clock', () => {
  it('12 hour', () => expect(whenLabel(Date.UTC(2026, 11, 15, 14, 35) / 1000, 86_400, 'UTC', '12h', 'en-GB')).toBe('2:35 pm'))
  it('24 hour is the default', () => expect(whenLabel(Date.UTC(2026, 11, 15, 14, 35) / 1000, 86_400, 'UTC')).toBe('14:35'))
})

describe('chartModel: alert limits and markers', () => {
  const rows = [s(0, 24), s(500, 26), s(1000, 25)]
  it('is unchanged without extras', () => { const m = chartModel(rows, 'water_temp', opt)!; expect([m.top, m.bottom, m.lines, m.marks]).toEqual([26, 24, [], []]) })
  it('widens the plot to include a limit and places the line', () => {
    const m = chartModel(rows, 'water_temp', { ...opt, lines: [30, 20] })!
    expect([m.top, m.bottom, m.low, m.high]).toEqual([30, 20, 24, 26])               // summary numbers stay the readings'
    expect(m.lines).toEqual([{ v: 30, y: 0 }, { v: 20, y: 100 }])
  })
  it('keeps only markers inside the range, as x positions', () => expect(chartModel(rows, 'water_temp', { ...opt, marks: [-5, 250, 2000] })!.marks).toEqual([75]))
})

describe('customRange', () => {
  const now = Date.parse('2026-12-16T12:00:00Z') / 1000
  it('covers whole local days, ending no later than now, with about 300 points', () => {
    const r = customRange('2026-12-01', '2026-12-10', now)!
    expect(r.from).toBe(new Date(2026, 11, 1).getTime() / 1000); expect(r.to).toBe(new Date(2026, 11, 11).getTime() / 1000 - 1)
    expect(r.secs).toBe(r.to - r.from); expect(r.step % 60).toBe(0); expect(r.secs / r.step).toBeLessThanOrEqual(320)
    expect(customRange('2026-12-16', '2026-12-16', now)!.to).toBe(now)
  })
  it('refuses missing or back-to-front dates', () => { for (const [a, b] of [['', '2026-12-10'], ['2026-12-10', ''], ['2026-12-10', '2026-12-01'], ['junk', '2026-12-01'], ['2027-01-01', '2027-01-02']]) expect(customRange(a, b, now)).toBeNull() })
})

describe('toCsv', () => {
  it('writes a header and one row per reading, empty when a value is missing', () => {
    expect(toCsv([{ ts: 0, water_temp: 25, tds: null }], 'F')).toBe('time,water_temperature_F,tds_ppm\n1970-01-01T00:00:00.000Z,77.00,\n')
  })
})
