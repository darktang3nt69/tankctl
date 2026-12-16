import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { EditTank } from './EditTank'

const api = vi.hoisted(() => ({ editTank: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))

it('sends only what changed, so the token stays unless a new one is typed', async () => {
  render(<QueryClientProvider client={new QueryClient()}><EditTank tank={{ id: 't1', name: 'Old', address: 'http://a' }} onClose={vi.fn()} /></QueryClientProvider>)
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'http://b' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(api.editTank).toHaveBeenCalledWith('t1', { address: 'http://b' }))
})
