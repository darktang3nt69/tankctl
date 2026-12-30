import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { TankView } from '@/lib/status'
import { FeedTab } from './FeedTab'

const api = vi.hoisted(() => ({ care: vi.fn(async () => ({ feed: { relays: ['pump'], minutes: 10 }, maintenance: { relays: ['pump'], minutes: 60, schedule: null }, active: null })), startCare: vi.fn(async () => ({})), stopCare: vi.fn() }))
vi.mock('@/lib/api', () => ({ api }))
afterEach(() => { cleanup(); localStorage.clear(); api.startCare.mockClear() })
const tank = (id: string, name: string, status = 'online'): TankView => ({ id, name, status, last_seen: 1, drift: null })
const open = (tanks: TankView[]) => { render(<QueryClientProvider client={new QueryClient()}><FeedTab tanks={tanks} /></QueryClientProvider>); fireEvent.click(screen.getByRole('button', { name: 'Feed' })) }

it('never feeds on the first tap, even with one tank', async () => {
  open([tank('a', 'Pond')])
  expect(await screen.findByRole('dialog')).toBeInTheDocument(); expect(api.startCare).not.toHaveBeenCalled()
})
it('feeds the tank that was picked, and not one that cannot be reached', async () => {
  open([tank('a', 'Pond'), tank('b', 'Reef'), tank('c', 'Tub', 'offline')])
  const row = async (name: string) => within(await screen.findByRole('listitem', { name })).findByRole('button', { name: /^Feed now/ })
  expect(await row('Tub')).toBeDisabled()
  fireEvent.click(await row('Reef'))
  await waitFor(() => expect(api.startCare).toHaveBeenCalledExactlyOnceWith('b', 'feed'))
})
