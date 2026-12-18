import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { Alerts } from './Alerts'

const rule = (id: number, tank_id: string | null) => ({ id, name: 'Water temperature', type: 'temp_range', severity: 'warning', enabled: true, params: {}, tank_id })
const api = vi.hoisted(() => ({
  alerts: vi.fn(async () => ({ active: [] })), rules: vi.fn(), targets: vi.fn(async () => ({ targets: [{ id: 1, name: 'Phone', kind: 'ntfy', config: {} }] })),
  tanks: vi.fn(async () => ({ tanks: [{ id: 't1', name: 'Pond', address: 'http://x', status: 'online', last_seen: 1, drift: null, state: null }, { id: 't2', name: 'Nano', address: 'http://y', status: 'online', last_seen: 1, drift: null, state: null }] })),
  patchRule: vi.fn(), ack: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api }))
const page = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Alerts /></MemoryRouter></QueryClientProvider>)

it('lists only the global rules, and links to tanks that have limits of their own', async () => {
  api.rules.mockResolvedValue({ rules: [rule(1, null), rule(2, 't1')] })
  page()
  expect(await screen.findAllByRole('switch', { name: 'Water temperature' })).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Pond' })).toHaveAttribute('href', '/tanks/t1/settings'); expect(screen.queryByRole('link', { name: 'Nano' })).not.toBeInTheDocument()
})

it('says nothing about custom limits when no tank has any', async () => {
  api.rules.mockResolvedValue({ rules: [rule(1, null)] })
  page(); await screen.findByRole('switch', { name: 'Water temperature' })
  expect(screen.queryByText(/Own limits for/)).not.toBeInTheDocument()
})
