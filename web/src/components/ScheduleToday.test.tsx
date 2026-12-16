import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ScheduleToday } from './ScheduleToday'
import type { TankView } from '@/lib/status'

const api = vi.hoisted(() => ({
  config: vi.fn(async (id: string) => ({ intent: { doc: { relays: id === 'a' ? [{ name: 'light', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }] : [{ name: 'pump', schedule: null }] } } })),
}))
vi.mock('@/lib/api', () => ({ api }))

const tank = (id: string, name: string): TankView => ({ id, name, status: 'online', last_seen: 1, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: {} } })

const show = (tanks: TankView[]) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ScheduleToday tanks={tanks} /></MemoryRouter></QueryClientProvider>)
afterEach(cleanup)

it('says in words when things are on, and offers to set up a tank that has no times', async () => {
  show([tank('a', 'Pond'), tank('b', 'Reef')])
  const pond = within(screen.getByRole('group', { name: 'Pond' })), reef = within(screen.getByRole('group', { name: 'Reef' }))
  expect(await pond.findByText('On from 09:00 to 21:00')).toBeInTheDocument()
  expect(await reef.findByText(/No on or off times yet/)).toBeInTheDocument()
  expect(reef.getByRole('link', { name: 'Set times for Reef' })).toHaveAttribute('href', '/tanks/b/schedule')
})
it('draws no time line when there is nothing to put on it', async () => {
  show([tank('b', 'Reef')])
  await screen.findByRole('link', { name: 'Set times for Reef' })
  expect(screen.queryByTestId('hours')).toBeNull()
})
