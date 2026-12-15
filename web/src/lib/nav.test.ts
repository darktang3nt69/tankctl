import { describe, expect, it } from 'vitest'
import { backTarget } from './nav'

describe('backTarget', () => {
  it('has none on the overview', () => expect(backTarget('/')).toBeNull())
  it('goes one level up', () => {
    expect(backTarget('/alerts')).toEqual({ to: '/', label: 'All tanks' })
    expect(backTarget('/tanks/t1')).toEqual({ to: '/', label: 'All tanks' })
    expect(backTarget('/tanks/t1/schedule')).toEqual({ to: '/tanks/t1', label: 'Back' })
  })
  it('ignores a trailing slash', () => expect(backTarget('/tanks/t1/')).toEqual({ to: '/', label: 'All tanks' }))
  it('a future deeper page still gets a way back', () => expect(backTarget('/tanks/t1/history/2026')).toEqual({ to: '/tanks/t1/history', label: 'Back' }))
})
