import { expect, it } from 'vitest'
import { posixTz, tzLabel } from './edit'

it('reads a POSIX zone as a plain UTC offset', () => {
  expect(tzLabel('<+0530>-5:30')).toBe('UTC+05:30')
  expect(tzLabel('IST-5:30')).toBe('UTC+05:30')
  expect(tzLabel('EST5')).toBe('UTC-05:00')
  expect(tzLabel('<-0330>3:30')).toBe('UTC-03:30')
  expect(tzLabel('UTC0')).toBe('UTC')
})
it('agrees with what the app writes', () => { for (const m of [-330, 300, 0, -60]) expect(tzLabel(posixTz(m))).toBe(m === 0 ? 'UTC' : `UTC${m < 0 ? '+' : '-'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`) })
it('leaves what it cannot read', () => expect(tzLabel('???')).toBe('???'))
