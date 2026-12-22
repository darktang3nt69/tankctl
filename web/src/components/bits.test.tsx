import { fireEvent, render, screen } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import { describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { BackLink, ThemeToggle, Trend, readings } from './bits'

it('switches between dark and light, one visible change per click', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {} }))
  render(<ThemeProvider attribute="class" defaultTheme="dark"><ThemeToggle /></ThemeProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
  expect(document.documentElement.classList.contains('light')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
  expect(document.documentElement.classList.contains('dark')).toBe(true)
})

it('BackLink is a link whose name says where it goes', () => {
  render(<MemoryRouter><BackLink to="/">All tanks</BackLink></MemoryRouter>)
  expect(screen.getByRole('link', { name: 'All tanks' })).toHaveAttribute('href', '/')
})

describe('readings in Fahrenheit', () => {
  it('converts temperature only', () => {
    const r = readings({ water_temp: { value: 25, valid: true }, tds: { value: 180, valid: true } }, 'F')
    expect(r.map((x) => [x.value, x.unit])).toEqual([['77.0', '°F'], ['180.0', 'ppm']])
  })
})

it('the little chart says what it is', () => {
  render(<Trend data={{ points: '0,12 100,12', low: 25, high: 25 }} unit="°C" />)
  expect(screen.getByText('Last 24 hours')).toBeInTheDocument(); expect(screen.getByText('Steady at 25.0 °C')).toBeInTheDocument()
})
