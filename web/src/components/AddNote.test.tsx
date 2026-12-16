import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AddNote } from './AddNote'

const api = vi.hoisted(() => ({ addNote: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))

it('saves the kind and details, then closes', async () => {
  const close = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}><AddNote tankId="t1" open onClose={close} /></QueryClientProvider>)
  fireEvent.change(screen.getByLabelText('What happened'), { target: { value: 'feeding' } })
  fireEvent.change(screen.getByLabelText('Details (optional)'), { target: { value: 'flakes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
  await waitFor(() => expect(api.addNote).toHaveBeenCalledWith('t1', { kind: 'feeding', text: 'flakes' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
})
