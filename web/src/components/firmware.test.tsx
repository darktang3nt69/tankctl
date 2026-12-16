import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FirmwareCard } from './firmware'

const api = vi.hoisted(() => ({ firmware: vi.fn(async () => ({ firmware: [{ version: '3.0.1', size: 2048 }, { version: '2.9.0', size: 2048, kept: true }] })), startOta: vi.fn(async () => ({})), otaStatus: vi.fn(async () => ({ tanks: {} })), delFirmware: vi.fn(async () => ({})), otaProgress: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/lib/live-provider', () => ({ useTanks: () => ({ data: { t1: { id: 't1', name: 'Living', status: 'online', state: { fw: '3.0.0' } } } }) }))

it('asks before updating a tank', async () => {
  render(<QueryClientProvider client={new QueryClient()}><FirmwareCard /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
  expect(api.startOta).not.toHaveBeenCalled()
  const dialog = await screen.findByRole('dialog')
  fireEvent.click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Update')!)
  await waitFor(() => expect(api.startOta).toHaveBeenCalledWith('t1', '3.0.1'))
})

it('calls an older version a roll back', async () => {
  render(<QueryClientProvider client={new QueryClient()}><FirmwareCard /></QueryClientProvider>)
  fireEvent.change(await screen.findByLabelText('Version for Living'), { target: { value: '2.9.0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Roll back' }))
  expect(await screen.findByRole('dialog')).toHaveTextContent('older version')
})

it('deletes a kept version only after its number is typed', async () => {
  render(<QueryClientProvider client={new QueryClient()}><FirmwareCard /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Delete 2.9.0' }))
  const go = await screen.findByRole('button', { name: 'Delete anyway' })
  expect(go).toBeDisabled(); expect(api.delFirmware).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: '2.9.0' } }); fireEvent.click(go)
  await waitFor(() => expect(api.delFirmware).toHaveBeenCalledWith('2.9.0', true))
})

it('shows that the tank acknowledged, and will not push again meanwhile', async () => {
  api.otaStatus.mockResolvedValue({ tanks: { t1: { version: '3.0.1', state: 'acknowledged', detail: '' } } })
  render(<QueryClientProvider client={new QueryClient()}><FirmwareCard /></QueryClientProvider>)
  expect(await screen.findByRole('status')).toHaveTextContent('3.0.1 acknowledged')
  expect(screen.getByRole('button', { name: 'Update' })).toBeDisabled()
})
