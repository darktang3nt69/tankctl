import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { ScheduleToday } from './ScheduleToday'
import type { TankView } from '@/lib/status'

const api = vi.hoisted(() => ({
  config: vi.fn(async (id: string) => ({ intent: { doc: { relays: id === 'a' ? [{ name: 'light', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }] : [{ name: 'pump', schedule: null }] } } })),
}))
vi.mock('@/lib/api', () => ({ api }))

const tank = (id: string, name: string): TankView => ({ id, name, status: 'online', last_seen: 1, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: {} } })

it('shows today for every tank, with a way to set up the ones that have nothing', async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ScheduleToday tanks={[tank('a', 'Pond'), tank('b', 'Reef')]} /></MemoryRouter></QueryClientProvider>)
  const pond = within(screen.getByRole('group', { name: 'Pond' })), reef = within(screen.getByRole('group', { name: 'Reef' }))
  expect(await pond.findByRole('img', { name: 'Light on 09:00 to 21:00' })).toBeInTheDocument()
  expect(await reef.findByText('Nothing scheduled')).toBeInTheDocument()
  expect(reef.getByRole('link', { name: 'Edit Reef schedule' })).toHaveAttribute('href', '/tanks/b/schedule')
})
