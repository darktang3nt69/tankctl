import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ScheduleEditor } from './ScheduleEditor'
import type { ConfigDoc } from '@/lib/edit'

const doc = {
  device: { tz: 'IST-5:30' },
  relays: [{ name: 'light', kind: 'light', gpio: 26, default_state: 'off', ceiling_s: 57600, mode: 'auto', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }],
  sensors: [{ id: 'tds', kind: 'tds_adc', gpio: 34 }],
} as unknown as ConfigDoc

describe('ScheduleEditor devices', () => {
  it('a device with no schedule offers one, and Always on or off clears it', () => {
    const onSave = vi.fn(); render(<ScheduleEditor doc={{ ...doc, relays: [{ ...doc.relays[0], schedule: null, default_state: 'on' }] } as ConfigDoc} blocked={null} saving={false} onSave={onSave} />)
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
