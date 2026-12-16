import { expect, it } from 'vitest'
import { applyMessage, type Tanks } from './live'

it('takes the new address when a device moves', () => {
  const tanks = { t1: { id: 't1', address: 'http://a' } } as unknown as Tanks
  expect(applyMessage(tanks, { type: 'tank_address', tank_id: 't1', data: { address: 'http://b' } }).t1.address).toBe('http://b')
})
