import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { NextUp } from './NextUp'

const plans = [{ name: 'light', windows: [{ on: '09:00', off: '17:00', days: 127 }] }, { name: 'pump', windows: null }]
const at = (h: number, m = 0) => () => ({ sod: h * 3600 + m * 60, dow: 2 })

it('counts down to the next event and lists what follows in order', () => {
  render(<NextUp plans={plans} feed={{ times: ['09:00'], relays: ['pump'], minutes: 5 }} now={at(15, 48)} />)
  expect(screen.getByRole('heading', { name: 'Coming up' })).toBeInTheDocument()
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['17:00Light offin 1h 12m', '09:00Feed, pump pauses 5 mintomorrow'])
})

it('shows nothing when nothing is scheduled or the tank clock is not known', () => {
  const none = render(<NextUp plans={[plans[1]]} now={at(12)} />)
  expect(none.container).toBeEmptyDOMElement()
  const noClock = render(<NextUp plans={plans} now={() => null} />)
  expect(noClock.container).toBeEmptyDOMElement()
})
