import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { DayDial, StatTiles } from './widgets'

it('draws today on a 24 h dial and says it in words', () => {
  render(<DayDial windows={[{ on: '09:00', off: '21:00', days: 127 }]} always="off" dow={0} sod={12 * 3600} />)
  expect(screen.getByRole('img')).toHaveAccessibleName('Today on 09:00 to 21:00')
})
it('shows a full ring for a relay that just stays on', () => {
  render(<DayDial windows={null} always="on" dow={0} sod={0} />)
  expect(screen.getByRole('img')).toHaveAccessibleName('Always on')
})
it('shows only the facts it has', () => {
  render(<StatTiles rssi={-58} uptime={7200} lastFed={null} />)
  expect(screen.getByText('Good')).toBeInTheDocument()
  expect(screen.getByText('2 h 0 min')).toBeInTheDocument()
  expect(screen.queryByText('Last fed')).not.toBeInTheDocument()
})
it('numbers the dial so it is not read as a 12 hour clock', () => {
  render(<DayDial windows={null} always="on" dow={0} sod={9 * 3600} />)
  for (const hour of ['0', '6', '12', '18']) expect(screen.getByText(hour)).toBeInTheDocument()
})
