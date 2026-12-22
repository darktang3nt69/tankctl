import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RelayCard } from './RelayCard'
import type { Relay } from '@/lib/status'
import type { RelayPlan } from './RelayCard'

afterEach(cleanup)
const off: Relay = { on: false, reason: 'schedule', latched: false, mode: 'auto', ceiling_s: 23400, override: null }
const plan: RelayPlan = { windows: [{ on: '14:00', off: '20:00', days: 127 }], defaultState: 'off' }
const at = { sod: 13 * 3600, dow: 2 }
const props = () => ({ name: 'light', relay: off, plan, now: () => at, disabled: false, busy: false, onOverride: vi.fn(), onCancel: vi.fn(), onRearm: vi.fn() })

describe('RelayCard', () => {
  it('shows state and reason with words, not colour alone', () => {
    render(<RelayCard {...props()} />)
    expect(screen.getByText('light')).toBeInTheDocument()
    expect(screen.getByText('Off')).toBeInTheDocument()
    expect(screen.getByText('Following schedule')).toBeInTheDocument()
    expect(screen.getByText('Next: on at 14:00')).toBeInTheDocument()
  })

  it('lists the schedule on the card, with the days when it is not every day', () => {
    render(<RelayCard {...props()} plan={{ windows: [{ on: '09:00', off: '17:00', days: 127 }, { on: '19:00', off: '21:00', days: 96 }], defaultState: 'off' }} />)
    expect(screen.getByText('09:00 to 17:00, every day')).toBeInTheDocument()
    expect(screen.getByText('19:00 to 21:00, Sat Sun')).toBeInTheDocument()
  })

  it('says what a relay with no schedule does instead of leaving a blank', () => {
    render(<RelayCard {...props()} plan={{ windows: null, defaultState: 'on' }} />)
    expect(screen.getByText('Normally on, day and night')).toBeInTheDocument()
    expect(screen.getByText('No schedule set')).toBeInTheDocument()
  })

  it('claims nothing about the schedule until it is known', () => {
    const { rerender } = render(<RelayCard {...props()} plan={null} planLoading />)
    expect(screen.getByText('Loading its schedule…')).toBeInTheDocument()
    expect(screen.queryByText('Normally off')).toBeNull(); expect(screen.queryByText('No schedule set')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Choose how long: light' }))
    expect(screen.getByText('Then it goes back to its usual setting.')).toBeInTheDocument()
    rerender(<RelayCard {...props()} plan={null} />)
    expect(screen.getByText('Its schedule is not known.')).toBeInTheDocument()
  })

  it('switches at once for an hour, like the switches on the overview', () => {
    const p = props(); render(<RelayCard {...p} />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn on for 1 hour: light' }))
    expect(p.onOverride).toHaveBeenCalledWith('on', 3600); expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before stopping a pump, but not before starting one', () => {
    const p = { ...props(), name: 'pump' }; const { rerender } = render(<RelayCard {...p} relay={{ ...off, on: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn off pump' }))
    expect(p.onOverride).not.toHaveBeenCalled(); expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Turn off for 1 hour' }))
    expect(p.onOverride).toHaveBeenCalledWith('off', 3600)
    rerender(<RelayCard {...p} relay={off} />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn on for 1 hour: pump', hidden: true }))
    expect(p.onOverride).toHaveBeenLastCalledWith('on', 3600)
  })

  it('override dialog says what happens at expiry and sends the command', () => {
    const p = props(); render(<RelayCard {...p} />)
    fireEvent.click(screen.getByRole('button', { name: 'Choose how long: light' }))
    fireEvent.click(screen.getByRole('radio', { name: '4 hours' }))
    expect(screen.getByText('then returns to schedule: ON until 20:00')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on for 4 hours' }))
    expect(p.onOverride).toHaveBeenCalledWith('on', 14400)
  })

  it('latched relay: red banner, no toggle, re-arm needs confirmation', () => {
    const p = props(); render(<RelayCard {...p} relay={{ ...off, latched: true, reason: 'cutoff_latched' }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Switched off')
    expect(screen.queryByRole('button', { name: /Turn on/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Re-enable light' }))
    expect(p.onRearm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, re-enable light' }))
    expect(p.onRearm).toHaveBeenCalledOnce()
  })

  it('active override offers cancel', () => {
    const p = props(); render(<RelayCard {...p} relay={{ ...off, on: true, reason: 'override', override: { state: 'on', ttl_s: 3600 } }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back to schedule: light' }))
    expect(p.onCancel).toHaveBeenCalledOnce()
  })

  it('tank offline disables commands', () => {
    render(<RelayCard {...props()} disabled />)
    expect(screen.getByRole('button', { name: 'Turn on for 1 hour: light' })).toBeDisabled()
  })
})

describe('RelayCard override countdown', () => {
  it('says how long is left', () => {
    const until = Date.now() / 1000 + 59 * 60
    render(<RelayCard {...props()} relay={{ ...off, on: true, reason: 'override', override: { state: 'on', ttl_s: 3600, until } }} />)
    expect(screen.getByText('Forced on, 59 min left')).toBeInTheDocument()
  })
})
