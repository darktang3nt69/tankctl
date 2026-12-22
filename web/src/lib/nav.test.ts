import { describe, expect, it } from 'vitest'
import { backTarget, pageKey, titleFor } from './nav'

describe('backTarget', () => {
  it('has none on the overview', () => expect(backTarget('/')).toBeNull())
  it('goes one level up', () => {
    expect(backTarget('/alerts')).toBeNull()
    expect(backTarget('/tanks/t1')).toEqual({ to: '/', label: 'All tanks' })
    expect(backTarget('/tanks/t1/schedule')).toEqual({ to: '/tanks/t1', label: 'Back' })
    expect(backTarget('/tanks/t1/settings')).toEqual({ to: '/tanks/t1', label: 'Back' })
    for (const p of ['alerts', 'schedule', 'pins']) expect(backTarget(`/tanks/t1/settings/${p}`)).toEqual({ to: '/tanks/t1', label: 'Back' })       // sections switch between each other
  })
  it('notification settings sit under alerts', () => expect(backTarget('/alerts/notifications')).toEqual({ to: '/alerts', label: 'Back' }))
  it('ignores a trailing slash', () => expect(backTarget('/tanks/t1/')).toEqual({ to: '/', label: 'All tanks' }))
  it('a future deeper page still gets a way back', () => expect(backTarget('/tanks/t1/history/2026')).toEqual({ to: '/tanks/t1/history', label: 'Back' }))
})

describe('titleFor', () => {
  it('names each page for the browser tab and history', () => {
    expect(titleFor('/')).toBe('Overview · TankCtl')
    expect(titleFor('/alerts')).toBe('Alerts · TankCtl')
    expect(titleFor('/alerts/notifications')).toBe('Notifications · TankCtl')
    expect(titleFor('/tanks/t1')).toBe('Tank · TankCtl')
    expect(titleFor('/tanks/t1/settings')).toBe("Tank's settings · TankCtl")
    expect(titleFor('/tanks/t1/settings/pins')).toBe("Tank's settings · TankCtl")
    expect(titleFor('/tanks/t1/history')).toBe('History · TankCtl')
    expect(titleFor('/nope')).toBe('Not found · TankCtl')
  })
})
it('titles and back link for settings', () => {
  for (const p of ['/settings', '/settings/tanks']) { expect(titleFor(p)).toBe('Settings · TankCtl'); expect(backTarget(p)).toBeNull() }
})
it('sections of a settings page are one page, so its menu stays put when you switch', () => {
  expect(pageKey('/settings/account')).toBe(pageKey('/settings'))
  expect(pageKey('/tanks/t1/settings/pins')).toBe(pageKey('/tanks/t1/settings/alerts'))
  expect(pageKey('/tanks/t1/settings')).not.toBe(pageKey('/tanks/t2/settings'))
  expect(pageKey('/tanks/t1/history')).not.toBe(pageKey('/tanks/t1'))
})
