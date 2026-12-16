import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TempBand } from './TempBand'

describe('TempBand', () => {
  it('shows the reading, says it is in range, and labels the limits', () => {
    render(<TempBand value={25} limits={{ min: 20, max: 30 }} />)
    expect(screen.getByText('25.0')).toBeInTheDocument()
    expect(screen.getByText('Within range')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /25\.0 °C.*20.*30/ })).toBeInTheDocument()
    expect(screen.getByText('20 °C')).toBeInTheDocument()
    expect(screen.getByText('30 °C')).toBeInTheDocument()
  })
  it('names the problem in words, not only colour', () => {
    const { rerender } = render(<TempBand value={33} limits={{ min: 20, max: 30 }} />)
    expect(screen.getByText('Too warm')).toBeInTheDocument()
    rerender(<TempBand value={12} limits={{ min: 20, max: 30 }} />)
    expect(screen.getByText('Too cold')).toBeInTheDocument()
  })
  it('without limits it is just the reading', () => {
    render(<TempBand value={25} limits={null} />)
    expect(screen.getByText('25.0')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })
  it('without a reading it says so', () => {
    render(<TempBand value={null} limits={{ min: 20, max: 30 }} />)
    expect(screen.getByText('No reading')).toBeInTheDocument()
  })
})

describe('TempBand in Fahrenheit', () => {
  it('converts the reading and the limit labels', () => {
    render(<TempBand value={25} limits={{ min: 20, max: 30 }} unit="F" />)
    expect(screen.getByText('77.0')).toBeInTheDocument(); expect(screen.getByText('°F')).toBeInTheDocument()
    expect(screen.getByText('68 °F')).toBeInTheDocument(); expect(screen.getByText('86 °F')).toBeInTheDocument()
  })
})
