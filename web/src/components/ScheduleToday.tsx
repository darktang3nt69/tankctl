/** What switches by itself today, per tank: said in words first, then drawn on a midnight-to-midnight line. */
import { useQueries } from '@tanstack/react-query'
import { CalendarClock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RELAY_ICON } from '@/components/icons'
import { api } from '@/lib/api'
import { daySegments } from '@/lib/edit'
import { hhmm, usePrefs } from '@/lib/prefs'
import { nextChangeText, relayKind } from '@/lib/present'
import { tankNow } from '@/lib/schedule'
import type { TankView } from '@/lib/status'

const cap = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export function ScheduleToday({ tanks }: { tanks: TankView[] }) {
  const [prefs] = usePrefs()
  const at = (m: number) => hhmm(hm(m), prefs.clock)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i) }, [])
  const configs = useQueries({ queries: tanks.map((t) => ({ queryKey: ['config', t.id], queryFn: () => api.config(t.id) })) })
  return (
    <section aria-labelledby="today" className="rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/6">
      <h2 id="today" className="flex items-center gap-2 text-base font-semibold"><CalendarClock className="size-5 text-primary" aria-hidden />Today's timers</h2>
      <p className="text-sm text-muted-foreground">When each tank switches things on and off by itself.</p>
      <div className="mt-3 flex flex-col gap-3">
        {tanks.map((t, i) => {
          const clock = t.state?.time.trusted ? tankNow(t.state.time.local, now) : null
          const rows = (configs[i].data?.intent?.doc.relays ?? []).filter((r) => r.schedule?.windows?.length)
          const link = 'flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60'
          return (
            <div key={t.id} role="group" aria-label={t.name} className="rounded-xl bg-muted/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <p className="min-w-0 font-semibold break-words">{t.name}</p>
                {rows.length > 0 && <Link to={`/tanks/${t.id}/schedule`} aria-label={`Change times for ${t.name}`} className={`${link} -my-2 text-primary hover:underline`}>Change times</Link>}
              </div>
              {!configs[i].isPending && rows.length === 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">No on or off times yet. Nothing switches by itself.</p>
                  <Link to={`/tanks/${t.id}/schedule`} aria-label={`Set times for ${t.name}`} className={`${link} bg-primary text-primary-foreground hover:bg-primary/90`}>Set times</Link>
                </div>
              )}
              {rows.length > 0 && !clock && <p className="text-sm text-warning">The tank does not know the time yet, so today's timers cannot be shown.</p>}
              {clock && rows.length > 0 && (
                <div className="mt-2 flex flex-col gap-3">
                  {rows.map((r) => {
                    const segs = daySegments(r.schedule!.windows, clock.dow)
                    const times = segs.length ? `On from ${segs.map(([a, b]) => `${at(a)} to ${at(b)}`).join(' and ')}` : 'Off all day today'
                    const next = nextChangeText(r.schedule!.windows, clock.sod, clock.dow, prefs.clock)?.replace('Next: on', 'Turns on').replace('Next: off', 'Turns off')
                    const Icon = RELAY_ICON[relayKind(r.name)]
                    return (
                      <div key={r.name} className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                          <span className="flex items-center gap-1.5 self-center font-medium"><Icon className="size-4 text-primary" aria-hidden />{cap(r.name)}</span>
                          <span>{times}</span>
                          <span className="ml-auto text-muted-foreground">{next}</span>
                        </div>
                        <div aria-hidden className="relative h-4 rounded-full bg-background">
                          {segs.map(([a, b]) => <span key={a} className="absolute inset-y-0 rounded-full bg-primary" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}
                          {[25, 50, 75].map((x) => <span key={x} className="absolute inset-y-0 w-px bg-foreground/15" style={{ left: `${x}%` }} />)}
                          <span className="absolute -inset-y-1 w-1 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-card" style={{ left: `${clock.sod / 864}%` }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {tanks.some((t, i) => t.state?.time.trusted && configs[i].data?.intent?.doc.relays.some((r) => r.schedule?.windows?.length)) && (
        <div aria-hidden className="mt-2 px-3">
          <div data-testid="hours" className="flex justify-between text-xs text-muted-foreground"><span>Midnight</span><span>{at(360)}</span><span>Noon</span><span>{at(1080)}</span><span>Midnight</span></div>
          <p className="mt-1 text-xs text-muted-foreground">Coloured means on. The white mark is now.</p>
        </div>
      )}
    </section>
  )
}
