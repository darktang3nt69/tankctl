import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import starter from '../../../contract/fixtures/config.valid.starter.json'
import { posixTz } from '@/lib/edit'
import { FirstSetup } from './FirstSetup'

it('creates the first settings for a new tank, matching the contract fixture', () => {
  const onSave = vi.fn(); render(<FirstSetup id="tank1" tz="<+0530>-5:30" saving={false} onSave={onSave} />)
  fireEvent.click(screen.getByLabelText('Temperature probe (GPIO 23)'))
  fireEvent.click(screen.getByRole('button', { name: 'Set up this tank' }))
  expect({ ...onSave.mock.calls[0][0], schema: 1, rev: 1 }).toEqual(starter)
})
it('will not create a tank with no relays or two on one pin', () => {
  render(<FirstSetup id="tank1" tz="UTC0" saving={false} onSave={vi.fn()} />)
  const button = screen.getByRole('button', { name: 'Set up this tank' })
  fireEvent.change(screen.getByLabelText('Pump output pin'), { target: { value: '26' } })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Pump'))
  expect(button).toBeEnabled()
  fireEvent.click(screen.getByLabelText('Light'))
  expect(button).toBeDisabled()
})
it('writes the time zone the way the device reads it', () => {
  expect([posixTz(-330), posixTz(0), posixTz(300)]).toEqual(['<+0530>-5:30', 'UTC0', '<-0500>5:00'])
})
it('tries each relay and the servo with the choices on screen, before anything is saved', () => {
  const onTry = vi.fn(), onSave = vi.fn(); render(<FirstSetup id="tank1" tz="UTC0" saving={false} onSave={onSave} onTry={onTry} />)
  fireEvent.change(screen.getByLabelText('Pump is wired to'), { target: { value: 'NC' } })
  fireEvent.click(screen.getByRole('button', { name: 'Test pump' }))
  fireEvent.click(screen.getByLabelText('Feeder servo'))
  fireEvent.change(screen.getByLabelText('Start position (degrees)'), { target: { value: '20' } })
  fireEvent.change(screen.getByLabelText('Swings per feed'), { target: { value: '3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Test servo' }))
  expect(onTry.mock.calls).toEqual([[{ type: 'relay', gpio: 27, coil_active: 'LOW', contact: 'NC' }], [{ type: 'feeder', gpio: 25, start: 20, angle: 90, portions: 3 }]])
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Set up this tank' }))
  expect(onSave.mock.calls[0][0].feeder).toEqual({ gpio: 25, start: 20, angle: 90, portions: 3 })
})
it('will not let the servo swing past its end', () => {
  render(<FirstSetup id="tank1" tz="UTC0" saving={false} onSave={vi.fn()} onTry={vi.fn()} />)
  fireEvent.click(screen.getByLabelText('Feeder servo'))
  fireEvent.change(screen.getByLabelText('Start position (degrees)'), { target: { value: '120' } })
  expect(screen.getByRole('button', { name: 'Set up this tank' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Test servo' })).toBeDisabled()
})
