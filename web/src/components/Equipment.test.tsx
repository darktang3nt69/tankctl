import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Equipment } from './Equipment'
import type { Relay, TankView } from '@/lib/status'

const api = vi.hoisted(() => ({ override: vi.fn(async () => ({})), cancel: vi.fn(async () => ({})) }))
vi.mock('@/lib/api', () => ({ api }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

const relay = (on: boolean): Relay => ({ on, reason: 'schedule', latched: false, override: null })
const tank = (over: Partial<TankView> = {}): TankView => ({ id: 't1', name: 'Pond', status: 'online', last_seen: 1, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: { light: relay(false), pump: relay(true) } }, ...over })
const show = (t = tank()) => render(<QueryClientProvider client={new QueryClient()}><Equipment t={t} /></QueryClientProvider>)

describe('Equipment switches', () => {
  it('switches the light straight away, for one hour', async () => {
    show(); fireEvent.click(screen.getByRole('switch', { name: 'Light' }))
    await waitFor(() => expect(api.override).toHaveBeenCalledWith('t1', 'light', 'on', 3600))
  })
  it('asks before stopping the pump', async () => {
    show(); fireEvent.click(screen.getByRole('switch', { name: 'Pump' }))
    expect(api.override).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, turn pump off' }))
    await waitFor(() => expect(api.override).toHaveBeenCalledWith('t1', 'pump', 'off', 3600))
  })
  it('keeps showing what the tank reports, not what was asked', () => {
    show(); fireEvent.click(screen.getByRole('switch', { name: 'Light' }))
    expect(screen.getByRole('switch', { name: 'Light' })).not.toBeChecked()
  })
  it('cannot switch a tank that is out of reach', () => {
    show(tank({ status: 'offline' }))
    expect(screen.getByRole('switch', { name: 'Pump' })).toBeDisabled()
  })
})
