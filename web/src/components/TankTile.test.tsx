import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { TankTile } from './TankTile'
import type { TankView } from '@/lib/status'

const api = vi.hoisted(() => ({ rules: vi.fn(async () => ({ rules: [{ type: 'temp_range', enabled: true, tank_id: null, params: { min_c: 22, max_c: 27 } }] })), history: vi.fn(async (_id: string) => ({ samples: [24, 0].map((h) => ({ ts: Date.now() / 1000 - h * 3600, water_temp: h ? 25 : 28, tds: null })) })), config: vi.fn(async (id: string) => ({ intent: { doc: { relays: id === 'a' ? [{ name: 'light', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }] : [{ name: 'light', schedule: null }], feeder: id === 'c' ? { gpio: 25 } : undefined } } })), override: vi.fn(async () => ({})), cancel: vi.fn(async () => ({})), care: vi.fn(async () => ({ feed: { relays: ['pump'], minutes: 10 }, maintenance: { relays: ['pump'], minutes: 60, schedule: null }, active: null })), startCare: vi.fn(async () => ({})), stopCare: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))
afterEach(() => { cleanup(); localStorage.clear() })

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
  expect(pond.getByRole('link', { name: 'Change times for Pond' })).toHaveAttribute('href', '/tanks/a/settings/schedule')
  expect(await reef.findByRole('link', { name: 'Set times for Reef' })).toBeInTheDocument()
  expect(reef.queryByText(/^On \d/)).toBeNull()
})

it('feeds from the card only where there is a feeder', async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{[tank('a', 'Pond', 24), tank('c', 'Tub', 25)].map((t) => <TankTile key={t.id} t={t} />)}</MemoryRouter></QueryClientProvider>)
  const tub = within(screen.getByRole('article', { name: 'Tub' }))
  fireEvent.click(await tub.findByRole('button', { name: 'Feed now: pump off 10 min' }))
  await waitFor(() => expect(api.startCare).toHaveBeenCalledWith('c', 'feed'))
  expect(within(screen.getByRole('article', { name: 'Pond' })).queryByRole('button', { name: /^Feed/ })).toBeNull()
})
it('a manual switch with no timer goes back to normal, not to a schedule', () => {
  const t = tank('b', 'Reef', 26)
  t.state!.relays = { light: { on: true, reason: 'override', latched: false, override: { state: 'on', ttl_s: 3600 } as never } }
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TankTile t={t} /></MemoryRouter></QueryClientProvider>)
  expect(screen.getByRole('button', { name: 'Light back to normal' })).toHaveTextContent('Back to normal')
})

it('has its timers and feed button at once on the next visit, so the page does not move', async () => {
  const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{[tank('a', 'Pond', 24), tank('c', 'Tub', 25)].map((t) => <TankTile key={t.id} t={t} />)}</MemoryRouter></QueryClientProvider>)
  const first = show()
  await screen.findByText('On 09:00 to 21:00'); await screen.findByRole('button', { name: /^Feed now/ })
  first.unmount(); api.config.mockImplementationOnce(() => new Promise(() => {})).mockImplementationOnce(() => new Promise(() => {})); api.care.mockImplementationOnce(() => new Promise(() => {}))
  show()
  expect(screen.getByText('On 09:00 to 21:00')).toBeInTheDocument(); expect(screen.getByRole('button', { name: /^Feed now/ })).toBeInTheDocument()
})

it('draws the last day against the tank\'s own alert limits, and says when it is too warm', async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TankTile t={tank('b', 'Reef', 28)} /></MemoryRouter></QueryClientProvider>)
  expect(await screen.findByText('Too warm')).toBeInTheDocument()
  expect(await screen.findByRole('img', { name: 'Last 24 hours: 25.0 to 28.0 °C. The alert range is 22 to 27 °C.' })).toBeInTheDocument()
})
it('a tank with no probe has no temperature, and asks for no history', () => {
  api.history.mockClear()
  const t = tank('b', 'Reef', 26); t.state!.sensors = { tds: { value: 310, valid: true } }
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TankTile t={t} /></MemoryRouter></QueryClientProvider>)
  expect(screen.getByText('310.0')).toBeInTheDocument(); expect(screen.queryByText('°C')).toBeNull(); expect(api.history).not.toHaveBeenCalled()
})
