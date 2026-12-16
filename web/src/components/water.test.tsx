import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Water } from './Water'

const on = { on: true, reason: 'default' }, off = { on: false, reason: 'default' }
const water = (ui: React.ReactElement) => render(ui).container.firstElementChild as HTMLElement

it('shows what the tank is doing: light rays when lit, moving water when pumping', () => {
  const busy = water(<Water relays={{ light: on, pump: on }} />)
  expect(busy.dataset).toMatchObject({ lit: 'true', pumping: 'true' })
  expect(busy.querySelectorAll('.water-bubble').length).toBeGreaterThan(0)
  const idle = water(<Water relays={{ light: off, pump: off }} />)
  expect(idle.dataset).toMatchObject({ lit: 'false', pumping: 'false' })
  expect(idle.querySelectorAll('.water-bubble').length).toBe(0)
})
