import { describe, expect, it } from 'vitest'
import { connectivity, dayLabel, type TankView } from './status'

const base = (o: Partial<TankView> = {}): TankView => ({
  id: 't', name: 'T', status: 'online', last_seen: 1000, drift: null,
  state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: { light: { on: false, reason: 'schedule', latched: false } } }, ...o,
})

describe('connectivity vocabulary (07 §1.3)', () => {
  it('online', () => expect(connectivity(base(), 1010)).toMatchObject({ label: 'Online', reasons: [] }))
  it('degraded lists every reason', () => {
    const t = base({ status: 'degraded', drift: 'device_ahead', state: { time: { trusted: false }, config: { rev: 2, valid: false }, relays: { light: { on: false, reason: 'cutoff_latched', latched: true } } } })
    const c = connectivity(t, 1010)
    expect(c.label).toBe('Degraded')
    expect(c.reasons).toEqual(expect.arrayContaining(['clock not set', 'settings problem', 'light switched off for safety', 'tank and app settings differ']))
  })
  it('drift alone degrades an otherwise online tank', () => expect(connectivity(base({ drift: 'device_ahead' }), 1010).label).toBe('Degraded'))
  it('offline shows last seen', () => expect(connectivity(base({ status: 'offline', last_seen: 1000 }), 1000 + 125)).toMatchObject({ label: 'Offline', detail: 'last seen 2 min ago' }))
  it('connecting maps to Pending', () => expect(connectivity(base({ status: 'connecting' }), 1010).label).toBe('Pending'))
  it('faults keep their own wording', () => {
    expect(connectivity(base({ status: 'auth_failed' }), 0).label).toBe('Auth failed')
    expect(connectivity(base({ status: 'identity_mismatch' }), 0).label).toBe('Wrong device')
  })
  it('flags stale state older than 60 s while online', () => {
    expect(connectivity(base(), 1000 + 61).stale).toBe(true)
    expect(connectivity(base(), 1000 + 59).stale).toBe(false)
  })
})

describe('dayLabel', () => {
  const now = new Date(2026, 11, 15, 12).getTime()
  it('today', () => expect(dayLabel(new Date(2026, 11, 15, 1).toISOString(), now)).toBe('Today'))
  it('yesterday', () => expect(dayLabel(new Date(2026, 11, 14, 23).toISOString(), now)).toBe('Yesterday'))
  it('older', () => expect(dayLabel(new Date(2026, 11, 3, 9).toISOString(), now)).toBe('3 Dec'))
})
