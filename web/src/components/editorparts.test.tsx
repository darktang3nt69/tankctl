import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ScheduleEditor } from './ScheduleEditor'
import type { ConfigDoc } from '@/lib/edit'

const doc = {
  device: { tz: 'IST-5:30' },
  relays: [{ name: 'light', kind: 'light', gpio: 26, default_state: 'off', ceiling_s: 57600, mode: 'auto', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }],
  sensors: [{ id: 'tds', kind: 'tds_adc', gpio: 34 }],
} as unknown as ConfigDoc
const show = (part?: 'schedule' | 'pins') => { const onSave = vi.fn(); render(<ScheduleEditor doc={doc} part={part} blocked={null} saving={false} onSave={onSave} />); return onSave }

describe('ScheduleEditor parts', () => {
  it('schedule: times and auto-off, no wiring', () => {
    show('schedule')
    expect(screen.getByLabelText('Light window 1 on')).toBeInTheDocument()
    expect(screen.getByLabelText('Light auto-off in hours')).toBeInTheDocument()
    for (const wiring of ['Light output pin', 'TDS sensor pin']) expect(screen.queryByLabelText(wiring)).not.toBeInTheDocument()
    expect(screen.queryByText('This tank has a feeder servo')).not.toBeInTheDocument()
  })
  it('pins: wiring, no times', () => {
    show('pins')
    for (const wiring of ['Light output pin', 'TDS sensor pin']) expect(screen.getByLabelText(wiring)).toBeInTheDocument()
    expect(screen.getByText('This tank has a feeder servo')).toBeInTheDocument()
    expect(screen.queryByLabelText('Light window 1 on')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Light auto-off in hours')).not.toBeInTheDocument()
  })
  it('a schedule edit saves the whole document, pins untouched', () => {
    const onSave = show('schedule')
    fireEvent.change(screen.getByLabelText('Light window 1 on'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(onSave.mock.calls[0][0].relays[0].gpio).toBe(26)
    expect(onSave.mock.calls[0][0].relays[0].schedule.windows[0].on).toBe('10:00')
  })
  it('a pin change still asks first', () => {
    show('pins')
    fireEvent.change(screen.getByLabelText('Light output pin'), { target: { value: '27' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(screen.getByText('Change output pins?')).toBeInTheDocument()
  })
  it('no part shows everything, as before', () => {
    show()
    expect(screen.getByLabelText('Light window 1 on')).toBeInTheDocument()
    expect(screen.getByLabelText('Light output pin')).toBeInTheDocument()
  })
  it('a device with no schedule offers one, and Always on or off clears it', () => {
    const onSave = vi.fn(); render(<ScheduleEditor part="schedule" doc={{ ...doc, relays: [{ ...doc.relays[0], schedule: null, default_state: 'on' }] } as ConfigDoc} blocked={null} saving={false} onSave={onSave} />)
    expect(screen.getByRole('button', { name: 'Always on' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'On a schedule' }))
    expect(screen.getByLabelText('Light window 1 on')).toHaveValue('09:00')
    expect(screen.getByRole('button', { name: 'On a schedule' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Always off' }))
    expect(screen.queryByLabelText('Light window 1 on')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(onSave.mock.calls[0][0].relays[0]).toMatchObject({ schedule: null, default_state: 'off' })
  })
})
