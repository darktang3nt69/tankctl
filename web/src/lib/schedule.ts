// Mirrors firmware-v2/core schedule_active for PREVIEW text only; the device remains the source of truth for what actually runs.
export type Window = { on: string; off: string; days: number }          // "HH:MM", days bit0=Mon..bit6=Sun = day the window STARTS
export const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export function isActive(ws: Window[], sodSec: number, dow: number): boolean {
  const prev = (dow + 6) % 7
  return ws.some((w) => {
    const on = minutes(w.on) * 60, off = minutes(w.off) * 60
    if (on < off) return !!(w.days >> dow & 1) && sodSec >= on && sodSec < off
    if (on > off) return (!!(w.days >> dow & 1) && sodSec >= on) || (!!(w.days >> prev & 1) && sodSec < off)
    return false
  })
}

export type Edge = { on: boolean; at: string; inMin: number; dayOffset: number }
/** Next on/off transition after the current minute, within 8 days; null if the schedule never changes. */
export function nextEdge(ws: Window[], sodSec: number, dow: number): Edge | null {
  const now = Math.floor(sodSec / 60), cur = isActive(ws, now * 60, dow)
  for (let step = 1; step <= 8 * 1440; step++) {
    const m = now + step, day = Math.floor(m / 1440), mm = m % 1440
    if (isActive(ws, mm * 60, (dow + day) % 7) !== cur) return { on: !cur, at: fmt(mm), inMin: step, dayOffset: day }
  }
  return null
}

/** "Now" in the tank's timezone, using the UTC offset of the device's own local-time string (assumes the device clock is right; callers check time.trusted). */
export function tankNow(localStr: string | undefined, nowMs: number): { sod: number; dow: number } {
  const m = localStr?.match(/([+-])(\d\d):(\d\d)$/)
  const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60) : -new Date(nowMs).getTimezoneOffset() * 60
  const t = Math.floor(nowMs / 1000) + off
  return { sod: ((t % 86400) + 86400) % 86400, dow: (Math.floor(t / 86400) + 3) % 7 }    // 1970-01-01 was a Thursday (Mon=0)
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** " on Tue and Thu", or nothing when it is every day. Bit 0 = Monday. */
export const onDays = (mask = 127) => (mask === 127 ? '' : ` on ${new Intl.ListFormat('en-GB').format(WEEKDAYS.filter((_, i) => mask >> i & 1))}`)
