import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ScheduleEditor } from './ScheduleEditor'
import type { ConfigDoc } from '@/lib/edit'

const doc: ConfigDoc = {
  device: { tz: 'IST-5:30' },
  relays: [{ name: 'light', kind: 'light', gpio: 26, default_state: 'off', ceiling_s: 57600, mode: 'auto', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }],
} as unknown as ConfigDoc
const setup = (props = {}) => {
  const onSave = vi.fn()
  render(<ScheduleEditor doc={doc} blocked={null} saving={false} onSave={onSave} {...props} />)
  return onSave
}
const save = () => screen.getByRole('button', { name: 'Save changes' })

describe('ScheduleEditor', () => {
  it('cannot save until something changes', () => { setup(); expect(save()).toBeDisabled() })
  it('saves the edited document and keeps fields it does not edit', () => {
    const onSave = setup()
    fireEvent.change(screen.getByLabelText('Light window 1 on'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Light window 1 Sunday' }))
    fireEvent.click(save())
    expect(onSave.mock.calls[0][0].relays[0]).toEqual({ ...doc.relays[0], schedule: { windows: [{ on: '10:00', off: '21:00', days: 63 }] } })
  })
  it('removing the last window clears the schedule', () => {
    const onSave = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Light window 1' }))
    fireEvent.click(save())
    expect(onSave.mock.calls[0][0].relays[0].schedule).toBeNull()
  })
  it('explains a problem and blocks saving', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Light auto-off in hours'), { target: { value: '2' } })
    expect(screen.getByRole('alert')).toHaveTextContent('longer than the 2 h auto-off time')
    expect(save()).toBeDisabled()
  })
  it('cannot save while blocked, and says why', () => {
    setup({ blocked: 'The tank is offline.' })
    fireEvent.change(screen.getByLabelText('Light window 1 on'), { target: { value: '10:00' } })
    expect(save()).toBeDisabled()
    expect(screen.getByText('The tank is offline.')).toBeInTheDocument()
  })
  it('a window is one line: times, day toggles and remove, with no week chart or presets', () => {
    const onSave = setup()
    expect(screen.queryByRole('img', { name: /weekly on-times/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /weekends/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Light window 1 Monday' }))
    fireEvent.click(save())
    expect(onSave.mock.calls[0][0].relays[0].schedule.windows[0].days & 1).toBe(0)
  })
  it('explains auto-off in a hint instead of a paragraph', () => {
    setup()
    expect(screen.getByLabelText('Light auto-off in hours')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /^About .* auto-off$/ })[0])
    expect(screen.getByText(/even if the schedule says on/)).toBeInTheDocument()
  })
  it('asks in an in-app dialog, not the browser, before a link throws away unsaved edits', () => {
    const confirm = vi.fn(() => false); vi.stubGlobal('confirm', confirm)
    setup()
    const a = document.body.appendChild(Object.assign(document.createElement('a'), { href: '#elsewhere' }))
    expect(fireEvent.click(a)).toBe(true)
    fireEvent.change(screen.getByLabelText('Light window 1 on'), { target: { value: '10:00' } })
    expect(fireEvent.click(a)).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    const went = vi.fn(); a.addEventListener('click', went)
    fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' }))
    expect(went).toHaveBeenCalledOnce()
    a.remove()
  })
  it('keeps you on the page when you choose to keep editing', async () => {
    setup()
    const a = document.body.appendChild(Object.assign(document.createElement('a'), { href: '#elsewhere' }))
    fireEvent.change(screen.getByLabelText('Light window 1 on'), { target: { value: '10:00' } })
    fireEvent.click(a)
    const went = vi.fn(); a.addEventListener('click', went)
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(went).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByLabelText('Light window 1 on')).toHaveValue('10:00')
    a.remove()
  })
})
