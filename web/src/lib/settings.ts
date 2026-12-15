import { hhmm } from './prefs'
/** Small pure helpers behind the Settings page. */
export function passwordProblem(old: string, next: string, again: string): string | null {
  if (!old) return 'Enter your current password.'
  if (next.length < 8) return 'Use at least 8 characters.'
  if (next !== again) return 'The two new passwords are different.'
  if (next === old) return 'Choose a password you have not used just now.'
  return null
}

export function tokenProblem(name: string, existing: string[]): string | null {
  const n = name.trim()
  if (!n) return 'Give the token a name.'
  if (!/^[\w-]{1,40}$/.test(n)) return 'Use letters, numbers, dash or underscore.'
  if (existing.includes(n)) return 'A token with that name exists already.'
  return null
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  const u = ['kB', 'MB', 'GB'], i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)) - 1)
  return `${(n / 1024 ** (i + 1)).toFixed(1)} ${u[i]}`
}

export function uptimeText(s: number): string {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  if (d) return `${d} d ${h} h`
  if (h) return `${h} h ${m} min`
  return m ? `${m} min` : 'under a minute'
}

export const REMIND = [0, 5, 10, 30, 60, 120] as const                 // minutes; 0 = never
export const RETENTION = [0, 30, 90, 180, 365] as const                // days; 0 = keep everything
export const remindLabel = (m: number) => (m === 0 ? 'Never' : m < 60 ? `Every ${m} minutes` : `Every ${m / 60} hour${m === 60 ? '' : 's'}`)
export const retentionLabel = (d: number) => (d === 0 ? 'Keep everything' : `Keep ${d} days`)

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Automatic, 15 Dec 2026 (2.0 MB)" from the file name the hub gave the backup. */
export function backupLabel(b: { name: string; bytes: number; at?: number }, clock: '12h' | '24h' = '24h'): string {
  const auto = /^hub-(\d{4})(\d\d)(\d\d)\.db$/.exec(b.name), safe = /^before-restore-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d\.db$/.exec(b.name)
  const day = (m: RegExpExecArray) => `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}`
  const what = auto ? `Automatic, ${day(auto)}` : safe ? `Saved before a restore, ${day(safe)} ${hhmm(`${safe[4]}:${safe[5]}`, clock)}` : b.name
  return `${what} (${bytes(b.bytes)})`
}
