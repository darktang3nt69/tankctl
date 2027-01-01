export type Override = { state: 'on' | 'off'; ttl_s: number; id?: string | null; remaining_s?: number; until?: number }
export type Relay = { on: boolean; reason: string; latched: boolean; mode?: string; ceiling_s?: number | null; override?: Override | null }
export type Sensor = { value: number | null; valid: boolean; unit?: string }
export type DeviceState = {
  time: { trusted: boolean; local?: string; tz?: string }
  config: { rev: number; valid: boolean; hash?: string | null }
  relays: Record<string, Relay>
  sensors?: Record<string, Sensor>
  net?: { rssi?: number }
  boot_id?: number; uptime_s?: number; uptime_at?: number; fw?: string
}
export type AlertItem = { rule: { id: number; name: string; severity: string }; subject: string; message: string }
export type TankView = {
  id: string; name: string; address?: string; status: string; last_seen: number | null; drift: string | null
  state?: DeviceState | null
  photo?: number | null
  proven?: boolean                                                        // the board has shown it holds the token
  cached?: boolean                                                        // kept from the last visit, shown until live data arrives
  pending?: Record<string, boolean>                                     // relay name -> command in flight (no optimistic relay state, principle 9)
  config?: { phase: 'pending' | 'applied' | 'rejected'; rev: number; errors?: { pointer: string; code: string }[] }
  alerts?: AlertItem[]
}

/** The device reports how long it had been running when the hub last read it; count on from there. */
export const uptimeNow = (s: DeviceState | null | undefined, nowSec: number) => (s?.uptime_s == null ? undefined : s.uptime_s + Math.max(0, Math.round(nowSec - (s.uptime_at ?? nowSec))))

export type Tone = 'ok' | 'warn' | 'muted' | 'pending' | 'bad'
export type Conn = { label: string; tone: Tone; reasons: string[]; detail?: string; stale: boolean }

export const ago = (s: number) => (s < 60 ? `${Math.max(0, Math.round(s))} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`)

/** Fixed status vocabulary (07 §1.3 #1): Online / Degraded / Offline / Pending, plus explicit faults. */
export function connectivity(t: TankView, nowSec: number): Conn {
  const age = t.last_seen == null ? Infinity : nowSec - t.last_seen
  if (t.cached) return { label: 'Saved', tone: 'muted', reasons: [], detail: t.last_seen == null ? 'reconnecting' : `last seen ${ago(age)}, reconnecting`, stale: true }
  if (t.status === 'auth_failed') return { label: 'Auth failed', tone: 'bad', reasons: [], stale: false }
  if (t.status === 'identity_mismatch') return { label: 'Wrong device', tone: 'bad', reasons: [], stale: false }
  if (t.status === 'offline') return { label: 'Offline', tone: 'muted', reasons: [], detail: t.last_seen == null ? 'never seen' : `last seen ${ago(age)}`, stale: true }
  if (t.status === 'connecting') return { label: 'Pending', tone: 'pending', reasons: [], stale: false }
  const s = t.state, reasons: string[] = []
  if (s && !s.time.trusted) reasons.push('clock not set')
  if (s && s.config.rev > 0 && !s.config.valid) reasons.push('settings problem')
  for (const [name, r] of Object.entries(s?.relays ?? {})) if (r.latched) reasons.push(`${name} switched off for safety`)
  if (t.drift) reasons.push('tank and app settings differ')
  const degraded = t.status === 'degraded' || reasons.length > 0
  return { label: degraded ? 'Degraded' : 'Online', tone: degraded ? 'warn' : 'ok', reasons, stale: age > 60 }
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Today", "Yesterday" or "3 Dec", in the browser's local days. */
export function dayLabel(iso: string, nowMs: number): string {
  const d = new Date(iso), n = new Date(nowMs), start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((start(n) - start(d)) / 86400000)
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : `${d.getDate()} ${MON[d.getMonth()]}`
}
