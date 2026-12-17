import { CalendarClock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { hhmm, usePrefs } from '@/lib/prefs'
import { minutes, nextEdge, type Window } from '@/lib/schedule'

type Clock = { sod: number; dow: number } | null
type Props = {
  plans: { name: string; windows: Window[] | null }[]
  feed?: { times?: string[]; relays: string[]; minutes: number }
  now: () => Clock
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')
const span = (min: number) => (min < 60 ? `${min}m` : min < 1440 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h`)
const dayName = (offset: number) => (offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : `in ${offset} days`)

/** What happens next, soonest first: each relay's next switch and each automatic feeding. */
export function NextUp({ plans, feed, now }: Props) {
  const [{ clock: style }] = usePrefs()
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t) }, [])
  const clock = now()
  if (!clock) return null
  const at = Math.floor(clock.sod / 60)
  const events = [
    ...plans.flatMap(({ name, windows }) => {
      const e = windows?.length ? nextEdge(windows, clock.sod, clock.dow) : null
      return e ? [{ at: e.at, inMin: e.inMin, day: e.dayOffset, what: `${cap(name)} ${e.on ? 'on' : 'off'}` }] : []
    }),
    ...(feed?.times ?? []).map((time) => {
      const day = minutes(time) > at ? 0 : 1
      return { at: time, inMin: minutes(time) - at + day * 1440, day, what: feed!.relays.length ? `Feed, ${feed!.relays.join(' and ')} pauses ${feed!.minutes} min` : 'Feed' }
    }),
  ].sort((a, b) => a.inMin - b.inMin)
  if (!events.length) return null
  return (
    <section aria-labelledby="coming-up" className="rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/10">
      <h2 id="coming-up" className="flex items-center gap-2 font-semibold"><CalendarClock className="size-4 text-muted-foreground" aria-hidden />Coming up</h2>
      <ol className="mt-1 divide-y">
        {events.slice(0, 4).map((e, i) => (
          <li key={`${e.what}${e.at}`} className="flex items-baseline gap-3 py-2 text-sm">
            <time className="w-16 shrink-0 font-mono font-semibold">{hhmm(e.at, style)}</time>
            <span className="min-w-0 flex-1">{e.what}</span>
            <span className={i ? 'text-xs text-muted-foreground' : 'text-xs font-semibold text-primary'}>{i ? dayName(e.day) : `in ${span(e.inMin)}`}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
