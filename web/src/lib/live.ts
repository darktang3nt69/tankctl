import type { AlertItem, TankView } from './status'

export type Tanks = Record<string, TankView>
export type ServerMsg = { v?: number; type: string; tank_id?: string; ts?: string; data?: any }

const tsSec = (m: ServerMsg) => (m.ts ? Date.parse(m.ts) / 1000 : null)

/** Pure reducer: applies one /ws message to the tank cache. Never mutates its input. */
export function applyMessage(tanks: Tanks, m: ServerMsg): Tanks {
  if (m.type === 'hello') {
    const out: Tanks = {}
    for (const t of m.data.tanks as TankView[]) out[t.id] = tanks[t.id] ? { ...tanks[t.id], ...t, state: tanks[t.id].state } : t
    return out
  }
  const id = m.tank_id, t = id ? tanks[id] : undefined
  if (!id || !t) return tanks
  const d = m.data ?? {}, seen = tsSec(m)
  const put = (patch: Partial<TankView>) => ({ ...tanks, [id]: { ...t, ...patch } })
  switch (m.type) {
    case 'tank_status': return put({ status: d.status, last_seen: seen ?? t.last_seen })
    case 'relay': {
      if (!t.state) return tanks
      const { name, ...r } = d; const pending = { ...t.pending }; delete pending[name]
      return put({ state: { ...t.state, relays: { ...t.state.relays, [name]: r } }, pending, last_seen: seen ?? t.last_seen })
    }
    case 'sample': {
      if (!t.state) return tanks
      const sensors = { ...t.state.sensors }
      for (const k of ['water_temp', 'tds']) if (d[k]) sensors[k] = { ...sensors[k], value: d[k].v, valid: d[k].valid }
      return put({ state: { ...t.state, sensors, net: d.rssi != null ? { ...t.state.net, rssi: d.rssi } : t.state.net }, last_seen: seen ?? t.last_seen })
    }
    case 'state': return put({ state: d })                  // the hub re-read the tank: countdowns, auto-off, outputs
    case 'drift': return put({ drift: d.drift })
    case 'tank_address': return put({ address: d.address })
    case 'config_pending': return put({ config: { phase: 'pending', rev: d.rev } })
    case 'config_applied':
      return put({ config: { phase: 'applied', rev: d.rev }, state: t.state && { ...t.state, config: { ...t.state.config, rev: d.rev, hash: d.hash, valid: true } } })
    case 'config_rejected': return put({ config: { phase: 'rejected', rev: d.rev, errors: d.errors } })
    case 'alert_firing': {
      const a = d as AlertItem, key = (x: AlertItem) => `${x.rule.id}/${x.subject}`
      return put({ alerts: [...(t.alerts ?? []).filter((x) => key(x) !== key(a)), a] })
    }
    case 'alert_resolved': {
      const a = d as AlertItem
      return put({ alerts: (t.alerts ?? []).filter((x) => !(x.rule.id === a.rule.id && x.subject === a.subject)) })
    }
    default: return tanks
  }
}
