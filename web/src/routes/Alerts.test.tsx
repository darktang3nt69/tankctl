import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/ui/sonner'
import { Alerts } from './Alerts'

const rule = (id: number, tank_id: string | null) => ({ id, name: 'Water temperature', type: 'temp_range', severity: 'warning', enabled: true, params: {}, tank_id })
const api = vi.hoisted(() => ({
  alerts: vi.fn(async () => ({ active: [] })), rules: vi.fn(), targets: vi.fn(async () => ({ targets: [{ id: 1, name: 'Phone', kind: 'ntfy', config: {} }] })),
  tanks: vi.fn(async () => ({ tanks: [{ id: 't1', name: 'Pond', address: 'http://x', status: 'online', last_seen: 1, drift: null, state: null }, { id: 't2', name: 'Nano', address: 'http://y', status: 'online', last_seen: 1, drift: null, state: null }] })),
  patchRule: vi.fn(), ack: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api }))
afterEach(cleanup)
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

it('says which tank an active alert is about', async () => {
  api.rules.mockResolvedValue({ rules: [rule(1, null)] })
  api.alerts.mockResolvedValue({ active: [{ rule_id: 1, rule: 'Tank offline', tank_id: 't2', subject: '', state: 'firing', detail: 'The tank is not answering', acked: false }] } as never)
  page()
  expect(await screen.findByRole('link', { name: /Nano: Tank offline.*The tank is not answering/ })).toHaveAttribute('href', '/tanks/t2')
})

it('keeps limits folded until Edit, and saves them for every tank', async () => {
  api.rules.mockResolvedValue({ rules: [{ ...rule(1, null), params: { min_c: 20, max_c: 30, for_s: 30 } }] })
  api.patchRule.mockResolvedValue({})
  page()
  expect(await screen.findByText('Warning · 20–30 °C · alerts after 30 s')).toBeInTheDocument()
  expect(screen.queryByLabelText(/Alert above/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Edit limits for Water temperature' }))
  fireEvent.change(screen.getByLabelText(/Alert above/), { target: { value: '29' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
  await waitFor(() => expect(api.patchRule).toHaveBeenCalledWith(1, { params: { min_c: 20, max_c: 29 } }))
})

it('uses plain words for a rule', async () => {
  api.rules.mockResolvedValue({ rules: [{ ...rule(5, null), type: 'cutoff_tripped', name: 'Cutoff tripped' }] })
  page()
  expect(await screen.findByRole('switch', { name: 'Switched off for safety' })).toBeInTheDocument()
  expect(screen.queryByText('Cutoff tripped')).toBeNull()
})

it('says which alert was changed, for every tank, and which one was acknowledged', async () => {
  api.rules.mockResolvedValue({ rules: [rule(1, null)] }); api.patchRule.mockResolvedValue({}); api.ack.mockResolvedValue({})
  api.alerts.mockResolvedValue({ active: [{ rule_id: 1, rule: 'Tank offline', tank_id: 't2', subject: '', state: 'firing', detail: 'The tank is not answering', acked: 0 }] } as never)
  render(<Toaster />); page()
  fireEvent.click(await screen.findByRole('switch', { name: 'Water temperature' }))
  expect(await screen.findByText('Alert off: Water temperature')).toBeInTheDocument()
  expect(screen.getByText('Every tank without its own setting: no message, and no warning in the app, if the water is too cold or too warm.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }))
  expect(await screen.findByText('Nano: Tank offline. No more reminders for it.')).toBeInTheDocument()
})
