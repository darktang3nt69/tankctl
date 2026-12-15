import { fireEvent, render, screen } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import { expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { BackLink, ThemeToggle } from './bits'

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
