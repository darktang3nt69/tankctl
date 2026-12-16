import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { TankTile } from './TankTile'
import type { TankView } from '@/lib/status'

const api = vi.hoisted(() => ({ config: vi.fn(async (id: string) => ({ intent: { doc: { relays: id === 'a' ? [{ name: 'light', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }] : [{ name: 'light', schedule: null }] } } })), override: vi.fn(async () => ({})), cancel: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))
afterEach(cleanup)

const tank = (id: string, name: string, temp: number): TankView => ({ id, name, status: 'online', last_seen: Date.now() / 1000, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: { light: { on: false, reason: 'default', latched: false, override: null } }, sensors: { water_temp: { value: temp, valid: true } } } })

it('each tank has its own reading, switches and link', async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{[tank('a', 'Pond', 24), tank('b', 'Reef', 26)].map((t) => <TankTile key={t.id} t={t} />)}</MemoryRouter></QueryClientProvider>)
  const reef = within(screen.getByRole('article', { name: 'Reef' }))
  expect(reef.getByText('26.0')).toBeInTheDocument()
  expect(reef.getByRole('link', { name: 'Open Reef' })).toHaveAttribute('href', '/tanks/b')
  fireEvent.click(reef.getByRole('switch', { name: 'Light' }))
  await waitFor(() => expect(api.override).toHaveBeenCalledWith('b', 'light', 'on', 3600))
})

it('shows each tank its own timers inside its card', async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{[tank('a', 'Pond', 24), tank('b', 'Reef', 26)].map((t) => <TankTile key={t.id} t={t} />)}</MemoryRouter></QueryClientProvider>)
  const pond = within(screen.getByRole('article', { name: 'Pond' })), reef = within(screen.getByRole('article', { name: 'Reef' }))
  expect(await pond.findByText('On 09:00 to 21:00')).toBeInTheDocument()
  expect(pond.getByRole('link', { name: 'Change times for Pond' })).toHaveAttribute('href', '/tanks/a/schedule')
  expect(await reef.findByRole('link', { name: 'Set times for Reef' })).toBeInTheDocument()
  expect(reef.queryByText(/^On \d/)).toBeNull()
})
