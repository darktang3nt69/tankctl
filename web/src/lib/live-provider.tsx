/** One socket, one cache: server messages are applied to the ['tanks'] query (07 §1.1); components only read queries. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { applyMessage, type ServerMsg, type Tanks } from './live'
import { checkVersion } from './new-version'

export type { Tanks }
const LiveCtx = createContext(true)
export const SAVED = 'tankctl-tanks'

/** What the last visit saw, marked as old and treated as not yet reachable, so nothing can be switched from it. */
export function savedTanks(): Tanks | undefined {
  try {
    const all = JSON.parse(localStorage.getItem(SAVED) ?? 'null') as Tanks | null
    return all ? Object.fromEntries(Object.entries(all).map(([id, t]) => [id, { ...t, status: 'connecting', cached: true }])) : undefined
  } catch { return undefined }
}

async function fetchTanks(): Promise<Tanks> {
  const [{ tanks }, { active }] = await Promise.all([api.tanks(), api.alerts()])
  const out: Tanks = {}
  for (const t of tanks) out[t.id] = { ...t, alerts: active.filter((a) => a.tank_id === t.id && a.state === 'firing').map((a) => ({ rule: { id: a.rule_id, name: a.rule, severity: a.severity }, subject: a.subject, message: a.detail })) }
  localStorage.setItem(SAVED, JSON.stringify(out))
  return out
}

const all = (t: Tanks) => t
/** One tank, in the same shape: a page about it is then not redrawn for the others. */
export const only = (id: string) => (t: Tanks): Tanks => (t[id] ? { [id]: t[id] } : {})
export const named = (t: Tanks) => Object.values(t).map(({ id, name }) => ({ id, name }))

/** pick: the part this component shows. It is redrawn only when that part changes. */
export function useTanks<T = Tanks>(pick: (t: Tanks) => T = all as never) {
  const live = useContext(LiveCtx)
  const q = useQuery({ queryKey: ['tanks'], queryFn: fetchTanks, placeholderData: savedTanks, select: pick, refetchInterval: live ? false : 30_000 })
  // opened while the hub is out of reach: the first fetch fails and drops the placeholder, so keep showing what was saved
  const kept = q.isError && !q.data ? savedTanks() : undefined
  return kept ? ({ ...q, data: pick(kept), isError: false, isPending: false, error: null } as unknown as typeof q) : q
}
export const useLiveStatus = () => useContext(LiveCtx)

export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [live, setLive] = useState(true)
  useEffect(() => {
    let ws: WebSocket, timer: number, tries = 0, closed = false, waiting: ServerMsg[] = [], flushing = 0, refetching = 0
    const stale = (...queryKey: string[]) => void qc.invalidateQueries({ queryKey })
    // hundreds of tanks send many messages a second: they are applied together, a few times a second
    const flush = () => {
      const ms = waiting; waiting = []; flushing = 0
      qc.setQueryData<Tanks>(['tanks'], (old) => old && ms.reduce(applyMessage, old))
      for (const id of new Set(ms.filter((m) => m.type === 'event').map((m) => m.tank_id!))) stale('events', id)
      for (const id of new Set(ms.filter((m) => m.type.startsWith('config_')).map((m) => m.tank_id!))) stale('config', id)
      // a status change brings a new device state the delta messages don't carry; after a hub restart every tank has one, so at most one request a second
      if (ms.some((m) => m.type === 'tank_status')) refetching ||= window.setTimeout(() => { refetching = 0; stale('tanks') }, 1000)
    }
    const open = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMsg
        if (m.type === 'hello') { tries = 0; setLive(true); stale('tanks'); void checkVersion(); return }
        waiting.push(m); flushing ||= window.setTimeout(flush, 200)
      }
      ws.onclose = (e) => {
        if (closed) return
        setLive(false)
        if (e.code === 4401) { void qc.invalidateQueries({ queryKey: ['me'] }); return }
        timer = window.setTimeout(open, Math.min(30_000, 1000 * 2 ** tries++))
      }
    }
    open()
    return () => { closed = true; for (const t of [timer, flushing, refetching]) window.clearTimeout(t); ws.close() }
  }, [qc])
  return <LiveCtx.Provider value={live}>{children}</LiveCtx.Provider>
}
