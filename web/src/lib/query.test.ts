import { describe, expect, it, vi } from 'vitest'
import { QueryObserver } from '@tanstack/react-query'
import { ApiError } from './api'
import { makeQueryClient } from './query'

const unauthorized = () => Promise.reject(new ApiError(401, 'unauthorized', 'login required'))

describe('expired session handling', () => {
  it('a 401 from the session check itself does not re-trigger the session check', async () => {
    const qc = makeQueryClient(), me = vi.fn(unauthorized)
    const stop = new QueryObserver(qc, { queryKey: ['me'], queryFn: me, retry: false }).subscribe(() => {})   // as App's useQuery does
    await new Promise((r) => setTimeout(r, 50))
    stop()
    expect(me).toHaveBeenCalledTimes(1)
  })
  it('a 401 from any other query invalidates the session check', async () => {
    const qc = makeQueryClient()
    qc.setQueryData(['me'], { user: 'admin' })
    await qc.fetchQuery({ queryKey: ['tanks'], queryFn: unauthorized, retry: false }).catch(() => {})
    expect(qc.getQueryState(['me'])?.isInvalidated).toBe(true)
  })
})
