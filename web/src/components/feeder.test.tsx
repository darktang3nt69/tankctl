import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { readings } from '@/components/bits'
import type { ConfigDoc } from '@/lib/edit'
import { ScheduleEditor } from './ScheduleEditor'

const doc: ConfigDoc = { device: { tz: 'IST-5:30' }, relays: [{ name: 'pump', kind: 'pump', gpio: 27, default_state: 'on', ceiling_s: null, mode: 'auto', schedule: null }], sensors: [] }

it('adds a feeder with its pin and rotation', () => {
  const onSave = vi.fn(); render(<ScheduleEditor doc={doc} blocked={null} saving={false} onSave={onSave} />)
  fireEvent.click(screen.getByLabelText('This tank has a feeder servo'))
  fireEvent.change(screen.getByLabelText('Rotation (degrees)'), { target: { value: '120' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(onSave.mock.calls[0][0].feeder).toEqual({ gpio: 13, start: 0, angle: 120, portions: 1 })
})
it('will not save a rotation a servo cannot do', () => {
  render(<ScheduleEditor doc={{ ...doc, feeder: { gpio: 25, angle: 90, portions: 1 } }} blocked={null} saving={false} onSave={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Rotation (degrees)'), { target: { value: '400' } })
  expect(within(document.body).getByRole('alert')).toHaveTextContent('1 to 180')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})
it('shows only the sensors a tank reports, and both while nothing is known', () => {
  expect(readings({}).length).toBe(0)
  expect(readings({ tds: { value: 1, valid: true } }).map((r) => r.key)).toEqual(['tds'])
  expect(readings(undefined).length).toBe(2)
})
