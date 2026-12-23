import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SAVED } from '@/lib/live-provider'
import { Tank } from './Tank'

const config = vi.hoisted(() => vi.fn())
const relay = { on: true, reason: 'default', latched: false, mode: 'auto', ceiling_s: null, override: null }
vi.mock('@/lib/api', () => {
  const known: Record<string, unknown> = {
    config, alerts: async () => ({ active: [] }),
    tanks: async () => ({ tanks: [{ id: 't1', name: 'Pond', address: 'http://x', status: 'online', last_seen: 1, drift: null, state: { sensors: {}, relays: { pump: relay }, time: { trusted: false }, config: { rev: 1, hash: '', valid: true } } }] }),
  }
  return { api: new Proxy({}, { get: (_t, k: string) => known[k] ?? (() => new Promise(() => {})) }) }
})
afterEach(cleanup)
const page = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/tanks/t1']}><Routes><Route path="/tanks/:id" element={<Tank />} /></Routes></MemoryRouter></QueryClientProvider>)

it('does not call a pump "normally off" while its settings load', async () => {
  config.mockReturnValue(new Promise(() => {})); page()
  expect(await screen.findByText('Loading its schedule…')).toBeInTheDocument()
  expect(screen.queryByText('Normally off')).toBeNull()
})

it('admits it when the settings cannot be loaded', async () => {
  config.mockRejectedValue(new Error('down')); page()
  expect(await screen.findByText('Its schedule is not known.')).toBeInTheDocument()
})

it('shows the real setting once it is there', async () => {
  config.mockResolvedValue({ intent: { doc: { relays: [{ name: 'pump', default_state: 'on', schedule: null }] } } }); page()
  expect(await screen.findByText('Normally on, day and night')).toBeInTheDocument()
})

it('says once that saved data is old, and since when', async () => {
  localStorage.setItem(SAVED, JSON.stringify({ t1: { id: 't1', name: 'Pond', status: 'online', last_seen: Date.now() / 1000 - 300, drift: null, state: null } }))
  config.mockReturnValue(new Promise(() => {})); page()
  expect(screen.getByText('last seen 5 min ago, reconnecting')).toBeInTheDocument(); expect(screen.queryByText(/Old data/)).toBeNull()
  localStorage.clear()
})
