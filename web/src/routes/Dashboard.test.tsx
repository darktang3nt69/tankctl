import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { Dashboard } from './Dashboard'

const api = vi.hoisted(() => ({ targets: vi.fn(async () => ({ targets: [] })), about: vi.fn(async () => ({ backup: { latest: null, at: null, count: 0 } })) }))
vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/lib/live-provider', () => ({ useTanks: () => ({ data: {}, isPending: false, error: null, refetch: vi.fn() }) }))

const page = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Dashboard /></MemoryRouter></QueryClientProvider>)
beforeEach(() => localStorage.clear())

it('lets you skip the setup checklist, remembers it, and still offers Add tank', async () => {
  const first = page()
  fireEvent.click(await screen.findByRole('button', { name: 'Skip setup' }))
  expect(screen.queryByText('Get set up')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Add tank/ })).toBeInTheDocument()
  first.unmount(); page()
  expect(await screen.findByRole('button', { name: /Add tank/ })).toBeInTheDocument()
  expect(screen.queryByText('Get set up')).not.toBeInTheDocument()
})
