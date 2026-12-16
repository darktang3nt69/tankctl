/** Today on one time line, a group per tank, so several schedules can be compared at a glance. */
import { useQueries } from '@tanstack/react-query'
import { CalendarClock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '@/lib/api'
import { daySegments } from '@/lib/edit'
import { usePrefs } from '@/lib/prefs'
import { nextChangeText } from '@/lib/present'
import { tankNow } from '@/lib/schedule'
import type { TankView } from '@/lib/status'

const cap = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export function ScheduleToday({ tanks }: { tanks: TankView[] }) {
  const [prefs] = usePrefs()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i) }, [])
  const configs = useQueries({ queries: tanks.map((t) => ({ queryKey: ['config', t.id], queryFn: () => api.config(t.id) })) })
  return (
    <section aria-labelledby="today" className="rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/6">
      <h2 id="today" className="flex items-center gap-2 text-xs font-semibold tracking-wider text-primary uppercase"><CalendarClock className="size-4" aria-hidden />Today's schedule</h2>
      <div className="divide-y">
        {tanks.map((t, i) => {
          const clock = t.state?.time.trusted ? tankNow(t.state.time.local, now) : null
          const rows = (configs[i].data?.intent?.doc.relays ?? []).filter((r) => r.schedule?.windows?.length)
          return (
            <div key={t.id} role="group" aria-label={t.name} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="flex items-center justify-between gap-3 sm:w-36 sm:shrink-0 sm:flex-col sm:items-start sm:gap-0">
                <p className="min-w-0 text-sm font-semibold break-words">{t.name}</p>
                <Link to={`/tanks/${t.id}/schedule`} aria-label={`Edit ${t.name} schedule`} className="rounded text-xs font-medium text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60">Edit</Link>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                {!configs[i].isPending && rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing scheduled</p>}
                {rows.length > 0 && !clock && <p className="text-sm text-warning">The tank's clock is not trusted, so today's times cannot be shown.</p>}
                {clock && rows.map((r) => {
                  const segs = daySegments(r.schedule!.windows, clock.dow)
                  return (
                    <div key={r.name} className="grid grid-cols-[4rem_1fr] items-center gap-x-3 gap-y-1 md:grid-cols-[4rem_1fr_9rem]">
                      <span className="truncate text-sm">{cap(r.name)}</span>
                      <div role="img" aria-label={segs.length ? `${cap(r.name)} on ${segs.map(([a, b]) => `${hm(a)} to ${hm(b)}`).join(', ')}` : `${cap(r.name)} off all day`} className="relative h-3 rounded-full bg-muted">
                        {segs.map(([a, b]) => <span key={a} className="absolute inset-y-0 rounded-full bg-primary/80" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}
                        <span aria-hidden className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${clock.sod / 864}%` }} />
                      </div>
                      <span className="col-start-2 text-xs text-muted-foreground md:col-start-auto md:text-right">{nextChangeText(r.schedule!.windows, clock.sod, clock.dow, prefs.clock)}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      {/* the hour marks line up with the bars above: same name and note columns */}
      <div aria-hidden className="flex gap-4">
        <span className="hidden w-36 shrink-0 sm:block" />
        <div className="grid flex-1 grid-cols-[4rem_1fr] gap-x-3 md:grid-cols-[4rem_1fr_9rem]"><span /><span className="flex justify-between font-mono text-xs text-muted-foreground"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></span></div>
      </div>
    </section>
  )
}
