import { beforeEach, expect, it } from 'vitest'
import { SAVED, savedTanks } from './live-provider'
import { connectivity } from './status'

beforeEach(() => localStorage.clear())

it('brings back the last visit as old, unreachable data', () => {
  localStorage.setItem(SAVED, JSON.stringify({ t1: { id: 't1', name: 'Pond', status: 'online', last_seen: 1, drift: null } }))
  const t = savedTanks()!.t1
  expect([t.status, t.cached, connectivity(t, 2).label]).toEqual(['connecting', true, 'Saved'])
})
it('ignores a broken store', () => { localStorage.setItem(SAVED, '{'); expect(savedTanks()).toBeUndefined() })
