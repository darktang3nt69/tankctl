import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AddDiscord, AddPhone, TempLimits } from './alerts'

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('TempLimits', () => {
  it('keeps what was typed until the hub confirms, and will not double-submit while busy', () => {
    const onSave = vi.fn(); const { rerender } = render(<TempLimits params={{ min_c: 20, max_c: 30 }} onSave={onSave} />)
    type('Alert above (°C)', '31'); fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
    expect(screen.getByLabelText('Alert above (°C)')).toHaveValue(31)                       // not reverted before the save is known
    onSave.mock.calls[0][1](); rerender(<TempLimits params={{ min_c: 20, max_c: 31 }} onSave={onSave} />)
    expect(screen.getByLabelText('Alert above (°C)')).toHaveValue(31)
    type('Alert above (°C)', '32'); rerender(<TempLimits params={{ min_c: 20, max_c: 31 }} busy onSave={onSave} />)
    expect(screen.getByRole('button', { name: 'Save limits' })).toBeDisabled()
  })
  it('saves both limits as numbers', () => {
    const onSave = vi.fn(); render(<TempLimits params={{ min_c: null, max_c: null }} onSave={onSave} />)
    type('Alert below (°C)', '20'); type('Alert above (°C)', '30.5')
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
    expect(onSave).toHaveBeenCalledWith({ min_c: 20, max_c: 30.5 }, expect.any(Function))
  })
  it('an empty box clears that limit', () => {
    const onSave = vi.fn(); render(<TempLimits params={{ min_c: 20, max_c: 30 }} onSave={onSave} />)
    type('Alert below (°C)', '')
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
    expect(onSave).toHaveBeenCalledWith({ min_c: null, max_c: 30 }, expect.any(Function))
  })
  it('rejects a low limit above the high one', () => {
    render(<TempLimits params={{ min_c: 20, max_c: 30 }} onSave={vi.fn()} />)
    type('Alert below (°C)', '31')
    expect(screen.getByRole('alert')).toHaveTextContent('lower limit must be below')
    expect(screen.getByRole('button', { name: 'Save limits' })).toBeDisabled()
  })
  it('says when nothing is set, because then it never fires', () => {
    render(<TempLimits params={{ min_c: null, max_c: null }} onSave={vi.fn()} />)
    expect(screen.getByText('No limits set, so this alert never fires.')).toBeInTheDocument()
  })
})

describe('AddPhone', () => {
  it('suggests a hard-to-guess topic and submits it', () => {
    const onAdd = vi.fn(); render(<AddPhone busy={false} onAdd={onAdd} />)
    const topic = (screen.getByLabelText('ntfy topic') as HTMLInputElement).value
    expect(topic).toMatch(/^tankctl-[a-z0-9]{12}$/)
    fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
    expect(onAdd).toHaveBeenCalledWith({ kind: 'ntfy', name: 'Phone', config: { topic } })
  })
  it('moves on to a fresh topic after adding', () => {
    render(<AddPhone busy={false} onAdd={vi.fn()} />)
    const first = (screen.getByLabelText('ntfy topic') as HTMLInputElement).value
    fireEvent.click(screen.getByRole('button', { name: 'Add phone' }))
    expect((screen.getByLabelText('ntfy topic') as HTMLInputElement).value).not.toBe(first)
  })
  it('refuses a topic ntfy would not accept', () => {
    render(<AddPhone busy={false} onAdd={vi.fn()} />)
    type('ntfy topic', 'my tank!')
    expect(screen.getByRole('button', { name: 'Add phone' })).toBeDisabled()
  })
})

describe('AddDiscord', () => {
  const url = 'https://discord.com/api/webhooks/123456/abc-DEF_9'
  it('submits a Discord webhook address', () => {
    const onAdd = vi.fn(); render(<AddDiscord busy={false} onAdd={onAdd} />)
    type('Discord webhook URL', url)
    fireEvent.click(screen.getByRole('button', { name: 'Add Discord' }))
    expect(onAdd).toHaveBeenCalledWith({ kind: 'discord', name: 'Discord', config: { url } })
  })
  it('empties the box after adding, so a second click cannot add it twice', () => {
    render(<AddDiscord busy={false} onAdd={vi.fn()} />)
    type('Discord webhook URL', url)
    fireEvent.click(screen.getByRole('button', { name: 'Add Discord' }))
    expect(screen.getByLabelText('Discord webhook URL')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Add Discord' })).toBeDisabled()
  })
  it.each(['', 'https://example.com/api/webhooks/1/a', 'http://discord.com/api/webhooks/1/a', 'my channel'])('refuses %j', (bad) => {
    render(<AddDiscord busy={false} onAdd={vi.fn()} />)
    type('Discord webhook URL', bad)
    expect(screen.getByRole('button', { name: 'Add Discord' })).toBeDisabled()
  })
})

describe('limits for other rules', () => {
  it('edits TDS limits in ppm', () => {
    const onSave = vi.fn(); render(<TempLimits type="tds_range" params={{ min: null, max: null }} onSave={onSave} />)
    type('Alert above (ppm)', '400'); fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
    expect(onSave).toHaveBeenCalledWith({ min: null, max: 400 }, expect.any(Function))
  })
  it('changes how long a rule waits, sending only that', () => {
    const onSave = vi.fn(); render(<TempLimits type="device_offline" params={{ for_s: 60 }} onSave={onSave} />)
    type('Wait before alerting (seconds)', '300'); fireEvent.click(screen.getByRole('button', { name: 'Save limits' }))
    expect(onSave).toHaveBeenCalledWith({ for_s: 300 }, expect.any(Function))
  })
})
