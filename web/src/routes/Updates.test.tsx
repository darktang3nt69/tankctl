import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Updates } from './Updates'

const api = vi.hoisted(() => ({
  firmware: vi.fn(async () => ({ firmware: [{ version: '3.0.1', size: 2048, created: 0, notes: 'Fixes pump' }] })),
  otaStatus: vi.fn(async () => ({ tanks: {} })),
  otaHistory: vi.fn(async () => ({ history: [{ id: 2, tank_id: 't1', tank: 'Living', t: '2026-12-16T10:00:00Z', type: 'ota_rolled_back', data: {} }] })),
}))
vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/lib/live-provider', () => ({ useTanks: () => ({ data: {} }) }))

it('lists releases with their notes and date, and past updates by tank', async () => {
  render(<QueryClientProvider client={new QueryClient()}><Updates /></QueryClientProvider>)
  expect(await screen.findByText('Fixes pump')).toBeInTheDocument()
  expect(screen.getByText(/KB · uploaded/)).toBeInTheDocument()
  expect(await screen.findByText(/Living: Firmware rolled back by itself/)).toBeInTheDocument()
})
