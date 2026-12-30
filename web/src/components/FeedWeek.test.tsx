import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FeedWeek } from './FeedWeek'

const events = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ api: { events } }))
afterEach(() => { cleanup(); vi.useRealTimers() })

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()          // December 2026, local time
const show = async (fed: string[], missed: string[]) => {
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 18), toFake: ['Date'] })
  events.mockImplementation(async (_id: string, type: string) => ({ events: (type === 'fed' ? fed : missed).map((t, id) => ({ id, t, type, data: {}, source: 'device' })) }))
  render(<QueryClientProvider client={new QueryClient()}><FeedWeek id="a" /></QueryClientProvider>)
  return (await screen.findAllByRole('listitem')).map((d) => d.getAttribute('aria-label'))
}

it('tells fed, missed and nothing planned apart, a week ending today', async () => {
  expect(await show([at(30, 9), at(29, 9), at(29, 18), at(27, 0), at(23, 9)], [at(28, 9), at(27, 18)])).toEqual([
    'Thursday 24 December: not fed', 'Friday 25 December: not fed', 'Saturday 26 December: not fed',
    'Sunday 27 December: fed once, 1 missed', 'Monday 28 December: 1 missed', 'Tuesday 29 December: fed 2 times', 'Wednesday 30 December, today: fed once',
  ])
  expect(screen.getByText('2 feedings missed')).toBeInTheDocument()
})
it('says nothing about missed feedings when there were none', async () => {
  await show([at(30, 9)], [])
  expect(screen.queryByText(/missed/)).toBeNull()
})
