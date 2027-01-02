import type { PinTest } from './edit'
import type { Week } from './week'
import type { DeviceState, Relay, TankView } from './status'
import type { ConfigDoc } from './edit'
import type { Sample } from './present'
import { forgetSaved } from './saved-query'

export class ApiError extends Error {
  status: number; code: string; errors?: ConfigError[]
  constructor(status: number, code: string, message: string, errors?: ConfigError[]) { super(message); this.status = status; this.code = code; this.errors = errors }
}
let csrf = ''
// relay names come from the board: encoded, so one can never steer a click to another route
const relayPath = (id: string, relay: string) => `/tanks/${encodeURIComponent(id)}/relays/${encodeURIComponent(relay)}`

async function call<T>(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<T> {
  const r = await fetch(`/api/v1${path}`, {
    method,
    headers: { ...extra, ...(body !== undefined && { 'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json' }), ...(method !== 'GET' && csrf && { 'X-TankCtl-CSRF': csrf }) },
    body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(r.status, j.error?.code ?? 'error', j.error?.message ?? (j.state === 'rejected' ? 'The device rejected these settings' : `HTTP ${r.status}`), j.error?.details?.errors ?? j.errors)
  return j as T
}

export type ConfigError = { pointer?: string; code?: string; message?: string }
export type Config = { intent: { rev: number; doc: ConfigDoc } | null; device_rev: number; drift: string | null }
export type ActiveAlert = { rule_id: number; rule: string; severity: string; tank_id: string; subject: string; detail: string; state: string; acked: number }
export type Pending = { id: string; address: string; mac: string; fw: string; replaces: boolean; key: string }
export type OtaStatus = { version: string; state: 'sending' | 'acknowledged' | 'installed' | 'refused' | 'no_answer' | 'rolled_back' | 'timed_out'; detail: string }
export type Firmware = { version: string; size: number; sha256?: string; created?: number; kept?: boolean; notes?: string }
export type CareKind = 'feed' | 'maintenance'
export type CareSchedule = { days: number; time: string; every_weeks: number; utc_offset_min: number }
export type Care = { feed: { relays: string[]; minutes: number; times?: string[]; utc_offset_min?: number; days?: number }; maintenance: { relays: string[]; minutes: number; schedule: CareSchedule | null }; active: { kind: CareKind; until: number; relays: string[]; fed?: boolean | null } | null }
export type Rule = { id: number; name: string; type: string; severity: string; enabled: boolean; params: Record<string, number | null>; tank_id: string | null }
export type Target = { id: number; name: string; kind: string; config: { topic?: string } }   // webhook URLs stay out of the UI on purpose
export type EventRow = { id: number; t: string; type: string; data: Record<string, unknown>; source: string }

export type HubSettings = { quiet: { enabled: boolean; start: string; end: string }; remind_after_min: number; retention_days: number }
export type TankOverrides = { quiet?: HubSettings['quiet']; remind_after_min?: number; retention_days?: number; notify_targets?: number[]; snooze_until?: number }
export type TankSettingsView = { global: HubSettings; overrides: TankOverrides; effective: HubSettings & { notify_targets: number[] | null; snooze_until: number }; snooze_until: number }
export type BackupFile = { name: string; at: number; bytes: number }
export type About = { version: string; uptime_s: number; db_bytes: number; tanks: number; samples: number; oldest_sample: number | null; backup: { latest: string | null; at: number | null; count: number } }

export const api = {
  me: async () => {
    // every way a session ends (expiry, sign out everywhere, new password, restore) ends up here: drop what this browser kept
    const m = await call<{ user: string | null; csrf: string | null; setup_skipped: boolean }>('GET', '/auth/me').catch((e) => { if (e.status === 401) forgetSaved(); throw e })
    csrf = m.csrf ?? ''; return m
  },
  login: async (name: string, password: string) => { const r = await call<{ user: string; csrf: string }>('POST', '/auth/login', { name, password }); csrf = r.csrf; return r },
  logout: () => call('POST', '/auth/logout'),
  skipSetup: () => call('POST', '/auth/setup-skipped'),
  week: (id: string) => call<Week>('GET', `/tanks/${id}/week`),
  putPhoto: (id: string, picture: Blob) => call('PUT', `/tanks/${id}/photo`, picture),
  delPhoto: (id: string) => call('DELETE', `/tanks/${id}/photo`),
  logoutAll: () => call('POST', '/auth/logout-all'),
  changePassword: (old: string, next: string) => call('POST', '/auth/password', { old, new: next }),
  tokens: () => call<{ tokens: string[] }>('GET', '/auth/tokens'),
  addToken: (name: string) => call<{ name: string; token: string }>('POST', '/auth/tokens', { name }),
  delToken: (name: string) => call('DELETE', `/auth/tokens/${encodeURIComponent(name)}`),
  settings: () => call<HubSettings>('GET', '/settings'),
  saveSettings: (b: Partial<HubSettings>) => call<HubSettings>('PUT', '/settings', b),
  tankSettings: (id: string) => call<TankSettingsView>('GET', `/tanks/${id}/settings`),
  saveTankSettings: (id: string, b: Record<string, unknown>) => call<TankSettingsView>('PUT', `/tanks/${id}/settings`, b),
  prune: (days: number) => call<{ deleted: number }>('POST', '/data/prune', { days }),
  backups: () => call<{ backups: BackupFile[] }>('GET', '/backups'),
  restoreFile: (f: Blob) => call<{ tanks: number }>('POST', '/restore', f),
  restoreNamed: (name: string) => call<{ tanks: number }>('POST', `/backups/${encodeURIComponent(name)}/restore`),
  about: () => call<About>('GET', '/about'),
  delTank: (id: string, purge: boolean) => call('DELETE', `/tanks/${id}?purge=${purge}`),
  reboot: (id: string) => call('POST', `/tanks/${id}/reboot`),
  tanks: () => call<{ tanks: TankView[] }>('GET', '/tanks'),
  addTank: (b: { id: string; name: string; address: string; token: string }) => call<TankView>('POST', '/tanks', b),
  state: (id: string) => call<TankView & { state: DeviceState | null }>('GET', `/tanks/${id}/state`),
  config: (id: string) => call<Config>('GET', `/tanks/${id}/config`),
  saveConfig: (id: string, doc: ConfigDoc) => call<{ rev: number; state: 'applied' | 'pending'; reason?: string }>('PUT', `/tanks/${id}/config`, { doc }),
  adopt: (id: string) => call('POST', `/tanks/${id}/config/adopt`),
  overwrite: (id: string) => call('POST', `/tanks/${id}/config/overwrite`),
  history: (id: string, from: number, step = 60, to?: number) => call<{ samples: Sample[] }>('GET', `/tanks/${id}/history?frm=${from}&step=${step}&limit=5000${to ? `&to=${to}` : ''}`),
  care: (id: string) => call<Care>('GET', `/tanks/${id}/care`),
  saveCare: (id: string, b: Pick<Care, 'feed' | 'maintenance'>) => call<Care>('PUT', `/tanks/${id}/care`, b),
  startCare: (id: string, kind: CareKind) => call<Care>('POST', `/tanks/${id}/care/start`, { kind }),
  stopCare: (id: string) => call<Care>('POST', `/tanks/${id}/care/stop`),
  firmware: () => call<{ firmware: Firmware[] }>('GET', '/firmware'),
  uploadFirmware: (file: Blob, version: string, sig: string, notes = '') => call('POST', `/firmware?version=${encodeURIComponent(version)}&notes=${encodeURIComponent(notes)}`, file, { 'X-Firmware-Signature': sig }),
  feeder: (id: string) => call('POST', `/tanks/${id}/feeder`),
  pinTest: (id: string, b: PinTest) => call('POST', `/tanks/${id}/pintest`, b),
  pending: () => call<{ pending: Pending[] }>('GET', '/pending'),
  acceptPending: (id: string, name: string, key: string) => call('POST', `/pending/${id}/accept`, { name, key }),
  rejectPending: (id: string) => call('DELETE', `/pending/${id}`),
  otaStatus: () => call<{ tanks: Record<string, OtaStatus> }>('GET', '/firmware/status'),
  otaHistory: () => call<{ history: (EventRow & { tank_id: string; tank: string })[] }>('GET', '/firmware/history'),
  delFirmware: (version: string, force = false) => call('DELETE', `/firmware/${version}${force ? '?force=true' : ''}`),
  startOta: (id: string, version: string) => call('POST', `/tanks/${id}/ota`, { version }),
  otaProgress: (id: string) => call<{ state: string; bytes: number; total: number; error?: string | null }>('GET', `/tanks/${id}/ota`),
  addNote: (id: string, b: { kind: string; text: string; values?: Record<string, number> }) => call('POST', `/tanks/${id}/notes`, b),
  delNote: (id: string, note: number) => call('DELETE', `/tanks/${id}/notes/${note}`),
  editTank: (id: string, b: { name?: string; address?: string; token?: string }) => call<TankView>('PATCH', `/tanks/${id}`, b),
  events: (id: string, type?: string, limit = 30) => call<{ events: EventRow[] }>('GET', `/tanks/${id}/events?limit=${limit}${type ? `&type=${type}` : ''}`),
  alerts: () => call<{ active: ActiveAlert[] }>('GET', '/alerts/active'),
  ack: (a: ActiveAlert) => call('POST', `/alerts/${a.rule_id}/${a.tank_id}/ack?subject=${encodeURIComponent(a.subject)}`),
  rules: () => call<{ rules: Rule[] }>('GET', '/alerts/rules'),
  patchRule: (id: number, body: Record<string, unknown>) => call<Rule>('PATCH', `/alerts/rules/${id}`, body),
  addRule: (body: Record<string, unknown>) => call<{ id: number }>('POST', '/alerts/rules', body),
  delRule: (id: number) => call('DELETE', `/alerts/rules/${id}`),
  pushKey: () => call<{ key: string }>('GET', '/push/key'),
  targets: () => call<{ targets: Target[] }>('GET', '/notify/targets'),
  addTarget: (t: { kind: string; name: string; config: Record<string, unknown> }) => call<{ id: number }>('POST', '/notify/targets', t),
  testTarget: (id: number) => call<{ delivered: boolean }>('POST', `/notify/targets/${id}/test`),
  delTarget: (id: number) => call('DELETE', `/notify/targets/${id}`),
  override: (id: string, relay: string, state: 'on' | 'off', ttl_s: number) =>
    call<{ relay: Relay }>('POST', `${relayPath(id, relay)}/override`, { state, ttl_s, id: `ui-${Math.random().toString(36).slice(2, 10)}`, source: 'web' }),
  cancel: (id: string, relay: string) => call('DELETE', `${relayPath(id, relay)}/override`),
  rearm: (id: string, relay: string) => call('POST', `${relayPath(id, relay)}/rearm`),
}
