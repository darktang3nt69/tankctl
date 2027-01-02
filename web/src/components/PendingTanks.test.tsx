import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { PendingTanks } from './PendingTanks'

const api = vi.hoisted(() => ({
  pending: vi.fn(async () => ({ pending: [{ id: 'tank2', address: 'http://192.168.2.60', mac: 'AA:BB', fw: '3.0.0', replaces: false, key: 'k1' }] })),
  acceptPending: vi.fn(async () => ({})), rejectPending: vi.fn(async () => ({})),
}))
vi.mock('@/lib/api', () => ({ api }))
const show = () => render(<QueryClientProvider client={new QueryClient()}><PendingTanks /></QueryClientProvider>)

it('accepts with the typed name', async () => {
  show()
  fireEvent.change(await screen.findByLabelText('Name for tank2'), { target: { value: 'Office' } })
  fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
  await waitFor(() => expect(api.acceptPending).toHaveBeenCalledWith('tank2', 'Office', 'k1'))
})
it('can be rejected, and offers no way to just dismiss it', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
  await waitFor(() => expect(api.rejectPending).toHaveBeenCalledWith('tank2'))
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Accept', 'Reject'])
})
