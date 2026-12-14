import type { DeviceState, Relay, TankView } from './status'
import type { ConfigDoc } from './edit'
import type { Sample } from './present'

export class ApiError extends Error {
  status: number; code: string; errors?: ConfigError[]
  constructor(status: number, code: string, message: string, errors?: ConfigError[]) { super(message); this.status = status; this.code = code; this.errors = errors }
}
let csrf = ''

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/v1${path}`, {
    method,
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && csrf && { 'X-TankCtl-CSRF': csrf }) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(r.status, j.error?.code ?? 'error', j.error?.message ?? (j.state === 'rejected' ? 'The device rejected these settings' : `HTTP ${r.status}`), j.error?.details?.errors ?? j.errors)
  return j as T
}

export type ConfigError = { pointer?: string; code?: string; message?: string }
export type Config = { intent: { rev: number; doc: ConfigDoc } | null; device_rev: number; drift: string | null }
export type ActiveAlert = { rule_id: number; rule: string; severity: string; tank_id: string; subject: string; detail: string; state: string }
export type EventRow = { id: number; t: string; type: string; data: Record<string, unknown>; source: string }

export const api = {
  me: async () => { const m = await call<{ user: string | null; csrf: string | null }>('GET', '/auth/me'); csrf = m.csrf ?? ''; return m },
  login: async (name: string, password: string) => { const r = await call<{ user: string; csrf: string }>('POST', '/auth/login', { name, password }); csrf = r.csrf; return r },
  logout: () => call('POST', '/auth/logout'),
  tanks: () => call<{ tanks: TankView[] }>('GET', '/tanks'),
  addTank: (b: { id: string; name: string; address: string; token: string }) => call<TankView>('POST', '/tanks', b),
  state: (id: string) => call<TankView & { state: DeviceState | null }>('GET', `/tanks/${id}/state`),
  config: (id: string) => call<Config>('GET', `/tanks/${id}/config`),
  saveConfig: (id: string, doc: ConfigDoc) => call<{ rev: number; state: 'applied' | 'pending' }>('PUT', `/tanks/${id}/config`, { doc }),
  adopt: (id: string) => call('POST', `/tanks/${id}/config/adopt`),
  overwrite: (id: string) => call('POST', `/tanks/${id}/config/overwrite`),
  history: (id: string, from: number) => call<{ samples: Sample[] }>('GET', `/tanks/${id}/history?frm=${from}&limit=5000`),
  events: (id: string) => call<{ events: EventRow[] }>('GET', `/tanks/${id}/events?limit=30`),
  alerts: () => call<{ active: ActiveAlert[] }>('GET', '/alerts/active'),
  override: (id: string, relay: string, state: 'on' | 'off', ttl_s: number) =>
    call<{ relay: Relay }>('POST', `/tanks/${id}/relays/${relay}/override`, { state, ttl_s, id: `ui-${Math.random().toString(36).slice(2, 10)}`, source: 'web' }),
  cancel: (id: string, relay: string) => call('DELETE', `/tanks/${id}/relays/${relay}/override`),
  rearm: (id: string, relay: string) => call('POST', `/tanks/${id}/relays/${relay}/rearm`),
}
