import { describe, expect, it } from 'vitest'
import { backTarget, titleFor } from './nav'

describe('backTarget', () => {
  it('has none on the overview', () => expect(backTarget('/')).toBeNull())
  it('goes one level up', () => {
    expect(backTarget('/alerts')).toEqual({ to: '/', label: 'All tanks' })
    expect(backTarget('/tanks/t1')).toEqual({ to: '/', label: 'All tanks' })
    expect(backTarget('/tanks/t1/schedule')).toEqual({ to: '/tanks/t1', label: 'Back' })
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
    expect(titleFor('/tanks/t1/schedule')).toBe('Schedule · TankCtl')
    expect(titleFor('/tanks/t1/history')).toBe('History · TankCtl')
    expect(titleFor('/nope')).toBe('Not found · TankCtl')
  })
})
it('titles and back link for settings', () => { expect(titleFor('/settings')).toBe('Settings · TankCtl'); expect(backTarget('/settings')).toEqual({ to: '/', label: 'All tanks' }) })
