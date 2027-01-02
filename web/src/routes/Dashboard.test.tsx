import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dashboard } from './Dashboard'

const server = vi.hoisted(() => ({ skipped: false }))
const api = vi.hoisted(() => ({ me: vi.fn(async () => ({ user: 'admin', setup_skipped: server.skipped })), skipSetup: vi.fn(async () => { server.skipped = true }),  targets: vi.fn(async () => ({ targets: [] })), about: vi.fn(async () => ({ backup: { latest: null, at: null, count: 0 } })) }))
vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/lib/live-provider', () => ({ useTanks: () => ({ data: {}, isPending: false, error: null, refetch: vi.fn() }) }))

afterEach(cleanup)
const page = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Dashboard /></MemoryRouter></QueryClientProvider>)
beforeEach(() => { localStorage.clear(); server.skipped = false })

it('lets you skip the setup checklist, tells the hub, and still offers Add tank', async () => {
  page()
  fireEvent.click(await screen.findByRole('button', { name: 'Skip setup' }))
  await waitFor(() => expect(screen.queryByText('Get set up')).not.toBeInTheDocument())
  expect(api.skipSetup).toHaveBeenCalled()
  expect(screen.getByRole('button', { name: /Add tank/ })).toBeInTheDocument()
})

it('does not show it in a browser that never saw it, once the user has skipped it', async () => {
  server.skipped = true; page()
  await waitFor(() => expect(api.targets).toHaveBeenCalled())
  expect(await screen.findByRole('button', { name: /Add tank/ })).toBeInTheDocument()
  expect(screen.queryByText('Get set up')).not.toBeInTheDocument()
})
