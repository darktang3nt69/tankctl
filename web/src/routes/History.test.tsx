import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { History } from './History'

vi.mock('@/lib/api', () => ({ api: { state: async (id: string) => ({ name: 'Tank', ...(id === 'bare' && { state: { sensors: {} } }) }), history: async () => ({ samples: [] }), events: async () => ({ events: [] }), rules: async () => ({ rules: [] }), week: async () => ({}) } }))

const Where = () => <p data-testid="where">{useLocation().search}</p>
const page = (url: string) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/tanks/:id/history" element={<><History /><Where /></>} /></Routes>
  </MemoryRouter></QueryClientProvider>)

it('keeps the chosen range in the address, so a link or reload shows the same view', async () => {
  page('/tanks/t1/history')
  fireEvent.click(await screen.findByRole('radio', { name: '7 days' }))
  expect(screen.getByTestId('where')).toHaveTextContent('?range=7d')
  expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked()                    // still here while the new range loads: the page does not blink
})
it('opens on the range named in the address', async () => {
  page('/tanks/t1/history?range=30d')
  expect(await screen.findByRole('radio', { name: '30 days' })).toBeChecked()
})
it('ignores a range it does not know', async () => {
  page('/tanks/t1/history?range=bogus')
  expect(await screen.findByRole('radio', { name: '24 hours' })).toBeChecked()
})
it('shows what a tank without sensors has been doing instead of an empty chart page', async () => {
  page('/tanks/bare/history')
  expect(await screen.findByText(/has no water sensors/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Activity' })).toBeInTheDocument()
})
