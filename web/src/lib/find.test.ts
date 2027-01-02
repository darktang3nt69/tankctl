import { expect, it } from 'vitest'
import { findTanks } from './find'
import type { TankView } from './status'

const tank = (id: string, name: string, status = 'online') => ({ id, name, status, last_seen: 1000, drift: null, state: null }) as unknown as TankView
const tanks = [tank('t1', 'Big Reef'), tank('t2', 'Reef'), tank('pond-9', 'Garden', 'offline')]
const names = (q: string) => findTanks(tanks, q, 1000).map((t) => t.name)

it('finds by name, id, status and several words, in any case', () => {
  expect(names('REEF')).toEqual(['Reef', 'Big Reef'])
  expect(names('pond-9')).toEqual(['Garden'])
  expect(names('offline')).toEqual(['Garden'])
  expect(names('reef big')).toEqual(['Big Reef'])
  expect(names('shark')).toEqual([])
  expect(names(' ')).toHaveLength(3)
})
