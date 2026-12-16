import { expect, it } from 'vitest'
import { groupEvents } from './group'

const e = (id: number, type: string, data: Record<string, unknown>, s: number) => ({ id, type, data, t: `2026-12-16T10:00:${String(s).padStart(2, '0')}Z`, source: 'device' })

it('folds what one feed did into one entry', () => {
  const rows = [e(4, 'fed', {}, 3), e(3, 'relay_changed', { relay: 'pump', on: false }, 2), e(2, 'override_started', { relay: 'pump' }, 2), e(1, 'care_started', { relays: ['pump'] }, 1)]
  expect(groupEvents(rows).map((g) => [g.event.id, g.more.map((m) => m.id)])).toEqual([[1, [4, 3, 2]]])
})
it('folds a relay change into the switch that caused it, and leaves the rest alone', () => {
  const rows = [e(3, 'relay_changed', { relay: 'pump' }, 30), e(2, 'override_ended', { relay: 'pump' }, 30), e(1, 'relay_changed', { relay: 'light' }, 5)]
  expect(groupEvents(rows).map((g) => [g.event.id, g.more.length])).toEqual([[2, 1], [1, 0]])
})
