import { describe, expect, it } from 'vitest'
import { applyMessage, type Tanks } from './live'
import type { TankView } from './status'

const tank = (o: Partial<TankView> = {}): TankView => ({ id: 'tank1', name: 'T', status: 'online', last_seen: 1, drift: null,
  state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: { light: { on: false, reason: 'schedule', latched: false } },
           sensors: { water_temp: { value: 25, valid: true }, tds: { value: 100, valid: true } }, net: { rssi: -50 } }, ...o })
const init = (): Tanks => ({ tank1: tank() })
const msg = (type: string, data: unknown, tank_id = 'tank1') => ({ v: 1, type, tank_id, ts: '2026-12-16T00:00:00Z', data })

describe('applyMessage', () => {
  it('hello replaces the tank list but keeps cached state for known tanks', () => {
    const r = applyMessage(init(), { v: 1, type: 'hello', data: { tanks: [{ id: 'tank1', name: 'T', status: 'offline', last_seen: 5, drift: null }, { id: 'tank2', name: 'N', status: 'connecting', last_seen: null, drift: null }] } })
    expect(Object.keys(r)).toEqual(['tank1', 'tank2'])
    expect(r.tank1.status).toBe('offline'); expect(r.tank1.state?.relays.light).toBeDefined()
    expect(r.tank2.state).toBeUndefined()
  })
  it('tank_status updates status only', () => {
    const r = applyMessage(init(), msg('tank_status', { status: 'degraded' }))
    expect(r.tank1.status).toBe('degraded'); expect(r.tank1.state?.config.rev).toBe(1)
  })
  it('relay frame replaces that relay and clears pending', () => {
    const s = init(); s.tank1.pending = { light: true }
    const r = applyMessage(s, msg('relay', { name: 'light', on: true, reason: 'override', latched: false, override: { state: 'on', ttl_s: 60, remaining_s: 60 } }))
    expect(r.tank1.state?.relays.light).toMatchObject({ on: true, reason: 'override' })
    expect(r.tank1.pending?.light).toBeUndefined()
  })
  it('sample updates sensors and rssi, invalid readings keep value but flag invalid', () => {
    const r = applyMessage(init(), msg('sample', { water_temp: { v: 27.5, valid: true }, tds: { v: null, valid: false }, rssi: -61 }))
    expect(r.tank1.state?.sensors?.water_temp).toEqual({ value: 27.5, valid: true })
    expect(r.tank1.state?.sensors?.tds).toMatchObject({ valid: false })
    expect(r.tank1.state?.net?.rssi).toBe(-61)
  })
  it('config_pending / applied / rejected drive a config status chip', () => {
    let r = applyMessage(init(), msg('config_pending', { rev: 2 })); expect(r.tank1.config).toEqual({ phase: 'pending', rev: 2 })
    r = applyMessage(r, msg('config_applied', { rev: 2, hash: 'h' })); expect(r.tank1.config).toEqual({ phase: 'applied', rev: 2 }); expect(r.tank1.state?.config.rev).toBe(2)
    r = applyMessage(r, msg('config_rejected', { rev: 3, errors: [{ pointer: '/relays/1/gpio', code: 'dup_gpio' }] }))
    expect(r.tank1.config).toMatchObject({ phase: 'rejected', rev: 3 })
  })
  it('alert_firing / resolved maintain a per-tank alert list', () => {
    let r = applyMessage(init(), msg('alert_firing', { rule: { id: 1, name: 'Tank offline', severity: 'critical' }, subject: '', message: 'tank is offline' }))
    expect(r.tank1.alerts).toHaveLength(1)
    r = applyMessage(r, msg('alert_resolved', { rule: { id: 1, name: 'Tank offline', severity: 'critical' }, subject: '', message: 'resolved' }))
    expect(r.tank1.alerts).toHaveLength(0)
  })
  it('unknown tank / unknown type are ignored, input is not mutated', () => {
    const s = init(); const before = JSON.stringify(s)
    expect(applyMessage(s, msg('relay', { name: 'x', on: true }, 'ghost'))).toEqual(s)
    expect(applyMessage(s, msg('whatever', {}))).toEqual(s)
    applyMessage(s, msg('tank_status', { status: 'offline' })); expect(JSON.stringify(s)).toBe(before)
  })
})

it('takes a re-read device state and a changed settings mismatch', () => {
  let r = applyMessage(init(), msg('state', { time: { trusted: true }, config: { rev: 2, valid: true }, relays: { light: { on: true, reason: 'default', latched: false, ceiling_s: null } } }))
  expect(r.tank1.state!.relays.light.ceiling_s).toBeNull()
  r = applyMessage(r, msg('drift', { drift: 'device_ahead' }))
  expect(r.tank1.drift).toBe('device_ahead')
  expect(applyMessage(r, msg('drift', { drift: null })).tank1.drift).toBeNull()
})
