import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TempCard } from './TempCard'

const now = Date.now() / 1000, limits = { min: 20, max: 30 }
/** Readings at these many hours ago, oldest first. */
const day = (...at: [hoursAgo: number, temp: number][]) => at.map(([h, water_temp]) => ({ ts: now - h * 3600, water_temp, tds: null }))
afterEach(cleanup)

describe('TempCard', () => {
  it('shows the reading, says it is in range, and draws the day between the labelled limits', () => {
    render(<TempCard value={25} limits={limits} samples={day([24, 24.6], [12, 24.1], [0, 25])} />)
    expect(screen.getByText('25.0')).toBeInTheDocument()
    expect(screen.getByText('Within range')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Last 24 hours: 24.1 to 25.0 °C. The alert range is 20 to 30 °C.' })).toBeInTheDocument()
    expect(screen.getByText('20°')).toBeInTheDocument(); expect(screen.getByText('30°')).toBeInTheDocument()
    expect(screen.getByText('Low 24.1 · High 25.0')).toBeInTheDocument()
  })
  it('says how it changed since yesterday, only when it knows yesterday', () => {
    const { rerender } = render(<TempCard value={25} limits={limits} samples={day([24, 24.6], [0, 25])} />)
    expect(screen.getByText('+0.4 since yesterday')).toBeInTheDocument()
    rerender(<TempCard value={24} limits={limits} samples={day([24, 24.6], [0, 24])} />)
    expect(screen.getByText('−0.6 since yesterday')).toBeInTheDocument()
    rerender(<TempCard value={24.6} limits={limits} samples={day([24, 24.6], [0, 24.6])} />)
    expect(screen.getByText('Same as yesterday')).toBeInTheDocument()
    rerender(<TempCard value={25} limits={limits} samples={day([3, 24.6], [0, 25])} />)
    expect(screen.queryByText(/yesterday/)).toBeNull()
  })
  it('names the problem in words, not only colour', () => {
    const { rerender } = render(<TempCard value={33} limits={limits} />)
    expect(screen.getByText('Too warm')).toBeInTheDocument()
    rerender(<TempCard value={12} limits={limits} />)
    expect(screen.getByText('Too cold')).toBeInTheDocument()
    rerender(<TempCard value={30} limits={limits} />)                  // exactly on a limit is still fine
    expect(screen.getByText('Within range')).toBeInTheDocument()
  })
  it('does not call an old reading fine', () => {
    render(<TempCard value={25} limits={limits} samples={day([24, 24.6], [2, 25])} stale />)
    expect(screen.getByText('Last reading')).toBeInTheDocument()
    expect(screen.queryByText('Within range')).toBeNull(); expect(screen.queryByText(/yesterday/)).toBeNull()
  })
  it('without limits it draws the day and judges nothing', () => {
    render(<TempCard value={25} limits={null} samples={day([24, 24.6], [0, 25])} />)
    expect(screen.getByRole('img', { name: 'Last 24 hours: 24.6 to 25.0 °C.' })).toBeInTheDocument()
    expect(screen.queryByText('Within range')).toBeNull()
  })
  it('without a reading or a history it says so', () => {
    render(<TempCard value={null} limits={limits} samples={[]} />)
    expect(screen.getByText('No reading')).toBeInTheDocument()
    expect(screen.getByText('No readings in the last 24 hours yet.')).toBeInTheDocument()
  })
  it('converts the reading, the change, the limits and the range', () => {
    render(<TempCard value={25} limits={limits} unit="F" samples={day([24, 24], [0, 25])} />)
    expect(screen.getByText('77.0')).toBeInTheDocument(); expect(screen.getByText('°F')).toBeInTheDocument()
    expect(screen.getByText('68°')).toBeInTheDocument(); expect(screen.getByText('86°')).toBeInTheDocument()
    expect(screen.getByText('+1.8 since yesterday')).toBeInTheDocument()
    expect(screen.getByText('Low 75.2 · High 77.0')).toBeInTheDocument()
  })
})
