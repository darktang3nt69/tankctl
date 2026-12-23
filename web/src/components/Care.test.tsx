import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { CareBar } from './CareBar'
import { CareSettings } from './CareSettings'

const api = vi.hoisted(() => ({ care: vi.fn(), startCare: vi.fn(async () => ({})), stopCare: vi.fn(async () => ({})), saveCare: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))
const base = { feed: { relays: ['pump'], minutes: 10 }, maintenance: { relays: ['pump'], minutes: 60, schedule: null }, active: null }
const show = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)
beforeEach(() => { localStorage.clear(); api.care.mockResolvedValue(base) })            // in braces: vitest would call a returned function after each test

it('feeds with one tap', async () => {
  show(<CareBar id="t1" disabled={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Feed: pump off 10 min' }))
  await waitFor(() => expect(api.startCare).toHaveBeenCalledWith('t1', 'feed'))
})
it('shows what is off while running, and finishes it', async () => {
  api.care.mockResolvedValue({ ...base, active: { kind: 'maintenance', relays: ['pump'], until: Date.now() / 1000 + 90 } })
  show(<CareBar id="t1" disabled={false} />)
  expect(await screen.findByRole('status')).toHaveTextContent('Maintenance: pump off, feeding paused, back in 1:')
  fireEvent.click(screen.getByRole('button', { name: 'Finish maintenance' }))
  await waitFor(() => expect(api.stopCare).toHaveBeenCalledWith('t1'))
})
it('reads sensibly when nothing needed switching off', async () => {
  cleanup()
  api.care.mockResolvedValue({ ...base, active: { kind: 'feed', relays: [], fed: true, until: Date.now() / 1000 + 90 } })
  show(<CareBar id="t1" disabled={false} />)
  expect(await screen.findByRole('status')).toHaveTextContent('Feeding: food dispensed, ends in 1:')
})
it('saves the chosen relays and a weekly reminder', async () => {
  show(<CareSettings id="t1" care={base} relays={['light', 'pump']} />)
  fireEvent.click(screen.getByLabelText('Remind me on a schedule'))
  fireEvent.click(screen.getByRole('button', { name: 'Sat' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save feed and maintenance' }))
  await waitFor(() => expect(api.saveCare).toHaveBeenCalledWith('t1', expect.objectContaining({ maintenance: expect.objectContaining({ schedule: expect.objectContaining({ days: 96, time: '10:00', every_weeks: 1 }) }) })))
})
it('sets the times the tank is fed by itself', async () => {
  cleanup()
  show(<CareSettings id="t1" care={base} relays={['pump']} feeder />)
  fireEvent.click(screen.getByRole('button', { name: 'Add a feeding time' }))
  fireEvent.change(screen.getByLabelText('Feeding time 1'), { target: { value: '18:30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save feed and maintenance' }))
  await waitFor(() => expect(api.saveCare).toHaveBeenLastCalledWith('t1', expect.objectContaining({ feed: expect.objectContaining({ times: ['18:30'], utc_offset_min: -new Date().getTimezoneOffset() }) })))
})
it('feeds only on the chosen weekdays', async () => {
  cleanup()
  show(<CareSettings id="t1" care={{ ...base, feed: { ...base.feed, times: ['10:30'] } }} relays={['pump']} feeder />)
  const days = within(screen.getByRole('group', { name: 'Feeding days' }))
  expect(days.getByRole('button', { name: 'Mon' })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(days.getByRole('button', { name: 'Mon' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save feed and maintenance' }))
  await waitFor(() => expect(api.saveCare).toHaveBeenLastCalledWith('t1', expect.objectContaining({ feed: expect.objectContaining({ days: 126 }) })))
  for (const d of ['Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) fireEvent.click(days.getByRole('button', { name: d }))
  expect(screen.getByRole('button', { name: 'Save feed and maintenance' })).toBeDisabled()          // no day at all would silently never feed
})
it('says which days it is fed when it is not every day', async () => {
  cleanup()
  api.care.mockResolvedValue({ ...base, feed: { ...base.feed, times: ['09:00'], days: 0b0101010 } })
  show(<CareBar id="t1" disabled={false} compact />)
  expect(await screen.findByText('Fed automatically at 09:00 on Tue, Thu and Sat')).toBeInTheDocument()
})
it('offers no feeding times on a tank without a feeder', () => {
  cleanup()
  show(<CareSettings id="t1" care={base} relays={['pump']} />)
  expect(screen.queryByRole('button', { name: 'Add a feeding time' })).toBeNull()
})
it('on a card shows only Feed, and when the tank is fed by itself', async () => {
  cleanup()
  api.care.mockResolvedValue({ ...base, feed: { ...base.feed, times: ['09:00', '18:00'] } })
  show(<CareBar id="t1" disabled={false} compact />)
  expect(await screen.findByRole('button', { name: 'Feed now: pump off 10 min' })).toBeInTheDocument()
  expect(screen.getByText('Fed automatically at 09:00 and 18:00')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /maintenance/i })).toBeNull()
})

it('keeps its place while it loads, and gives it up if it cannot', async () => {
  cleanup()
  let fail = (_: Error) => {}
  api.care.mockImplementation(() => new Promise((_, no) => { fail = no }))
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CareBar id="t9" disabled={false} /></QueryClientProvider>)
  expect(screen.getByLabelText('Loading feeding and maintenance')).toBeInTheDocument()
  fail(new Error('down'))
  await waitFor(() => expect(screen.queryByLabelText('Loading feeding and maintenance')).toBeNull())
})
