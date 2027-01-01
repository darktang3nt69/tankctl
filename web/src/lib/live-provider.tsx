/** One socket, one cache: server messages are applied to the ['tanks'] query (07 §1.1); components only read queries. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import { applyMessage, type ServerMsg, type Tanks } from './live'
import { checkVersion } from './new-version'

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

export function useTanks() {
  const live = useContext(LiveCtx)
  const q = useQuery({ queryKey: ['tanks'], queryFn: fetchTanks, placeholderData: savedTanks, refetchInterval: live ? false : 30_000 })
  // opened while the hub is out of reach: the first fetch fails and drops the placeholder, so keep showing what was saved
  const kept = q.isError && !q.data ? savedTanks() : undefined
  return kept ? ({ ...q, data: kept, isError: false, isPending: false, error: null } as unknown as typeof q) : q
}
export const useLiveStatus = () => useContext(LiveCtx)

export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [live, setLive] = useState(true)
  useEffect(() => {
    let ws: WebSocket, timer: number, tries = 0, closed = false
    const open = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as ServerMsg
        if (m.type === 'hello') { tries = 0; setLive(true); void qc.invalidateQueries({ queryKey: ['tanks'] }); void checkVersion() }
        else qc.setQueryData<Tanks>(['tanks'], (old) => old && applyMessage(old, m))
        if (m.type === 'event') void qc.invalidateQueries({ queryKey: ['events', m.tank_id] })
        if (m.type.startsWith('config_')) void qc.invalidateQueries({ queryKey: ['config', m.tank_id] })
        // a status change brings a new device state the delta messages don't carry
        if (m.type === 'tank_status') void qc.invalidateQueries({ queryKey: ['tanks'] })
      }
      ws.onclose = (e) => {
        if (closed) return
        setLive(false)
        if (e.code === 4401) { void qc.invalidateQueries({ queryKey: ['me'] }); return }
        timer = window.setTimeout(open, Math.min(30_000, 1000 * 2 ** tries++))
      }
    }
    open()
    return () => { closed = true; window.clearTimeout(timer); ws.close() }
  }, [qc])
  return <LiveCtx.Provider value={live}>{children}</LiveCtx.Provider>
}
