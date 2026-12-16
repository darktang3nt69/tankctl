import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RangePicker, SeriesChart } from './history'

// jsdom has no PointerEvent, so clientX would be dropped
if (!('PointerEvent' in window)) Object.assign(window, { PointerEvent: class extends MouseEvent { pointerType: string; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerType = i.pointerType ?? '' } } })
const points = [{ ts: 0, v: 20, x: 0, y: 100 }, { ts: 3600, v: 25, x: 150, y: 50 }, { ts: 7200, v: 30, x: 300, y: 0 }]
const m = { paths: ['M0,100 L150,50 L300,0'], low: 20, high: 30, top: 30, bottom: 20, lines: [], marks: [], notes: [], avg: 25, last: 28, points, from: 0, to: 7200 }
const chart = () => screen.getByRole('group', { name: /Water temperature/ })

describe('RangePicker', () => {
  it('marks the chosen range and reports a change', () => {
    const on = vi.fn(); render(<RangePicker value="24h" onChange={on} />)
    expect(screen.getByRole('radio', { name: '24 hours' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }))
    expect(on).toHaveBeenCalledWith('7d')
  })
})

describe('SeriesChart', () => {
  it('says what it shows in words as well as a picture', () => {
    render(<SeriesChart title="Water temperature" unit="°C" model={m} />)
    expect(screen.getByRole('img', { name: /Water temperature.*20.*30/ })).toBeInTheDocument()
    expect(screen.getByText('Lowest')).toBeInTheDocument()
    expect(screen.getByText('28.0 °C')).toBeInTheDocument()      // latest
  })
  it('explains when there is nothing to draw', () => {
    render(<SeriesChart title="TDS" unit="ppm" model={null} />)
    expect(screen.getByText(/No readings in this period/)).toBeInTheDocument()
  })
  it('keyboard: arrows move a marker and the exact value is read out', () => {
    render(<SeriesChart title="Water temperature" unit="°C" model={m} secs={86_400} />)
    fireEvent.keyDown(chart(), { key: 'ArrowRight' })
    expect(screen.getByRole('status')).toHaveTextContent('20.0 °C')                 // first press lands on the oldest reading
    fireEvent.keyDown(chart(), { key: 'ArrowRight' })
    expect(screen.getByRole('status')).toHaveTextContent('25.0 °C')
    fireEvent.keyDown(chart(), { key: 'End' })
    expect(screen.getByRole('status')).toHaveTextContent('30.0 °C')
    fireEvent.keyDown(chart(), { key: 'Escape' })
    expect(screen.getByRole('status')).not.toHaveTextContent('°C')
  })
  it('pointer: hovering reads out the reading nearest the pointer', () => {
    render(<SeriesChart title="Water temperature" unit="°C" model={m} secs={86_400} />)
    const svg = chart().querySelector('svg')!
    svg.getBoundingClientRect = () => ({ left: 0, width: 600, top: 0, height: 160, right: 600, bottom: 160, x: 0, y: 0, toJSON() {} })
    fireEvent.pointerMove(svg, { clientX: 290, pointerType: 'mouse' })              // 290/600 of the way, which is x=145 of 300
    expect(screen.getByRole('status')).toHaveTextContent('25.0 °C')
    fireEvent.pointerLeave(svg)
    expect(screen.getByRole('status')).not.toHaveTextContent('°C')
  })
  it('labels the start, middle and end of the time axis', () => {
    render(<SeriesChart title="Water temperature" unit="°C" model={m} secs={86_400} />)
    expect(screen.getAllByTestId('tick')).toHaveLength(3)
  })
})

describe('SeriesChart: limits and alerts', () => {
  it('names the limit lines and counts alerts in words', () => {
    render(<SeriesChart title="Water temperature" unit="°C" model={{ ...m, top: 32, lines: [{ v: 32, y: 0 }], marks: [100, 200] }} limitLabels={['Alert limits 20.0 to 32.0 °C']} />)
    expect(screen.getByText(/Alert limits 20.0 to 32.0/)).toBeInTheDocument(); expect(screen.getByText(/2 alerts started in this period/)).toBeInTheDocument()
  })
})
