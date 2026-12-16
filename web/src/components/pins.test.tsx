import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ConfigDoc } from '@/lib/edit'
import { ScheduleEditor } from './ScheduleEditor'

const relay = (name: 'light' | 'pump', gpio: number) => ({ name, kind: name, gpio, default_state: 'on' as const, ceiling_s: name === 'pump' ? null : 3600, mode: 'auto' as const, schedule: null })
const doc: ConfigDoc = { device: { tz: 'IST-5:30' }, relays: [relay('light', 26), relay('pump', 27)], sensors: [{ id: 'water_temp', kind: 'ds18b20', gpio: 23 }, { id: 'tds', kind: 'tds_adc', gpio: 34 }] }
const setup = () => { const onSave = vi.fn(); render(<ScheduleEditor doc={doc} blocked={null} saving={false} onSave={onSave} />); return onSave }
const pick = (label: string, gpio: number) => fireEvent.change(screen.getByLabelText(label), { target: { value: String(gpio) } })

it('asks before saving a changed pin, then sends the whole config with it', () => {
  const onSave = setup()
  pick('Light output pin', 25)
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(onSave).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveTextContent('Light: GPIO 26 to GPIO 25')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, change the pins' }))
  expect(onSave.mock.calls[0][0].relays[0].gpio).toBe(25)
  expect(onSave.mock.calls[0][0].sensors).toEqual(doc.sensors)
})
it('will not save two things on one pin', () => {
  setup()
  pick('Light output pin', 27)
  expect(screen.getAllByRole('alert')[0]).toHaveTextContent('GPIO 27 is also used by Pump')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})
it('offers only analog pins for TDS', () => {
  setup()
  const options = [...screen.getByLabelText('TDS sensor pin').querySelectorAll('option')].map((o) => Number(o.value))
  expect(options).toEqual([32, 33, 34, 35, 36, 39])
})
it('offers pins 2, 4, 5 and 12, and warns about the ones read at power-up', () => {
  cleanup()
  setup()
  const options = [...screen.getByLabelText('Light output pin').querySelectorAll('option')].map((o) => Number(o.value))
  expect(options.slice(0, 4)).toEqual([2, 4, 5, 12])
  expect(options).not.toContain(6)
  pick('Light output pin', 4)
  expect(screen.queryByText(/read at power-up|clicks at power-up/)).toBeNull()
  pick('Light output pin', 12)
  expect(screen.getByText(/the board may not start/)).toBeInTheDocument()
})
