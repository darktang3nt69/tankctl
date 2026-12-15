import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RangePicker, SeriesChart } from './history'

const m = { paths: ['M0,100 L300,0'], low: 20, high: 30, avg: 25, last: 28 }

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
})
