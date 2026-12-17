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

/** A countdown to the next scheduled thing, then a departure board of what follows: each relay's next switch and each automatic feeding. */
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
  const [first] = events
  return (
    <section aria-label="Coming up" className={events.length > 1 ? 'grid gap-4 sm:grid-cols-[2fr_3fr]' : 'grid gap-4'}>
      <div className="flex flex-col justify-center rounded-2xl bg-card p-5 shadow-surface">
        <p className="text-sm text-muted-foreground">{first.what} · {hhmm(first.at, style)}</p>
        <p className="text-6xl font-extrabold tracking-tight text-warning">{span(first.inMin)}</p>
      </div>
      {events.length > 1 && (
      <ol className="divide-y self-center border-y">
        {events.slice(0, 4).map((e) => (
          <li key={`${e.what}${e.at}`} className="flex items-baseline gap-4 py-2.5">
            <time className="w-20 shrink-0 font-mono text-xl font-bold">{hhmm(e.at, style)}</time>
            <span className="min-w-0 flex-1 text-sm font-semibold">{e.what}</span>
            <span className="text-xs text-muted-foreground">{dayName(e.day)}</span>
          </li>
        ))}
      </ol>
      )}
    </section>
  )
}
