import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { ConfigDoc } from '@/lib/edit'
import { ScheduleEditor } from './ScheduleEditor'

const doc: ConfigDoc = { device: { tz: 'IST-5:30' }, relays: [{ name: 'light', kind: 'light', gpio: 26, default_state: 'off', ceiling_s: 3600, mode: 'auto', schedule: null }] }
const show = (relays: Record<string, { on: boolean; override?: unknown }>, onTest = vi.fn()) => { render(<ScheduleEditor doc={doc} blocked={null} saving={false} onSave={vi.fn()} relays={relays} onTest={onTest} />); return onTest }

it('flips the relay the other way for a moment', () => {
  const onTest = show({ light: { on: false } })
  fireEvent.click(screen.getByRole('button', { name: 'Test: turn Light on for 3 s' }))
  expect(onTest).toHaveBeenCalledWith('light', 'on')
})
it('is off while the pin is unsaved, or the relay is already switched by hand', () => {
  show({ light: { on: true } })
  fireEvent.change(screen.getByLabelText('Light output pin'), { target: { value: '25' } })
  expect(screen.getByRole('button', { name: 'Test: turn Light off for 3 s' })).toBeDisabled()
})
it('does not replace a manual switch that is running', () => {
  show({ light: { on: true, override: {} } })
  expect(screen.getByRole('button', { name: 'Test: turn Light off for 3 s' })).toBeDisabled()
})
