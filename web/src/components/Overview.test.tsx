import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { Overview } from './Overview'

const api = vi.hoisted(() => ({
  config: vi.fn(async () => ({ intent: null })), history: vi.fn(async () => ({ samples: [] })),
  rules: vi.fn(async () => ({ rules: [{ id: 1, name: 'Water temperature', enabled: true }] })),
}))
vi.mock('@/lib/api', () => ({ api }))

it('shows the temperature the tank reports, and no sensor it does not have', async () => {
  const t = { id: 't1', name: 'Pond', status: 'online', last_seen: Date.now() / 1000, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: {}, sensors: { water_temp: { value: 24.5, valid: true } } } }
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Overview t={t} /></MemoryRouter></QueryClientProvider>)
  expect(screen.getByText('24.5')).toBeInTheDocument()
  expect(screen.queryByText('TDS')).toBeNull()
  expect(await screen.findByText('Normal')).toBeInTheDocument()
})
