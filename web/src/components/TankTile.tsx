/** One tank on the overview: what it reads, its switches and timers, and what is wrong. Each tank shows only what it has. */
import NumberFlow from '@number-flow/react'
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { readings } from '@/components/bits'
import { Equipment } from '@/components/Equipment'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { Folding } from '@/components/motion'
import { CareBar } from '@/components/CareBar'
import { Water } from '@/components/Water'
import { api } from '@/lib/api'
import { daySegments } from '@/lib/edit'
import { photoUrl } from '@/lib/photo'
import { hhmm, usePrefs, type Prefs } from '@/lib/prefs'
import { nextChangeText } from '@/lib/present'
import { useSavedQuery } from '@/lib/saved-query'
import { tankNow, type Window } from '@/lib/schedule'
import { ago, connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** One relay's timer today, midnight to midnight: the words, then the same thing drawn. The white mark is now. */
function DayBar({ windows, sod, dow, clock }: { windows: Window[]; sod: number; dow: number; clock: Prefs['clock'] }) {
  const segs = daySegments(windows, dow), at = (m: number) => hhmm(hm(m), clock)
  return (
    <div className="flex basis-full flex-col gap-1 pb-2.5">
      <p className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
        <span className="text-foreground">{segs.length ? `On ${segs.map(([a, b]) => `${at(a)} to ${at(b)}`).join(' and ')}` : 'Off all day today'}</span>
        <span>{nextChangeText(windows, sod, dow, clock)?.replace('Next: on', 'Turns on').replace('Next: off', 'Turns off')}</span>
      </p>
      <div aria-hidden className="relative h-1.5 rounded-full bg-background">
        {segs.map(([a, b]) => <span key={a} className="absolute inset-y-0 rounded-full bg-primary" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}
        <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${sod / 864}%` }} />
      </div>
    </div>
  )
}

export function TankTile({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const c = connectivity(t, now), title = useId()
  const config = useSavedQuery(['config', t.id], () => api.config(t.id))
  const clock = t.state?.time.trusted ? tankNow(t.state.time.local, now * 1000) : null
  const windows = (name: string) => config.data?.intent?.doc.relays.find((r) => r.name === name)?.schedule?.windows ?? []
  const names = Object.keys(t.state?.relays ?? {}), timed = names.some((n) => windows(n).length > 0)
  return (
    <article aria-labelledby={title} className={cn('flex h-full min-w-0 flex-col overflow-hidden rounded-2xl bg-card shadow-surface ring-1 ring-foreground/6 transition-shadow duration-300', !!t.alerts?.length && 'ring-2 ring-destructive/70')}>
      <Water relays={t.state?.relays} still={c.tone !== 'ok'} photo={photoUrl(t)} className="min-h-24 px-3 pt-3 pb-6">
        <div className="flex items-center justify-between gap-2">
          <h2 id={title} className="min-w-0 text-lg font-semibold break-words">{t.name}</h2>
          <span className="shrink-0 rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span>
        </div>
        <dl className="flex flex-wrap gap-x-5">
          {readings(t.state?.sensors, prefs.unit).map((r) => (
            <div key={r.key} className="flex items-baseline gap-1.5">
              <dt className="self-center text-sky-100/80"><r.Icon className="size-4" aria-hidden /><span className="sr-only">{r.short}</span></dt>
              <dd className="font-mono text-2xl font-semibold">{r.value === '—' ? r.value : <NumberFlow value={Number(r.value)} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} />}<span className="ml-1 text-xs font-normal text-sky-100/80">{r.unit}</span></dd>
            </div>
          ))}
        </dl>
      </Water>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <AnimatePresence initial={false}>{t.alerts?.map((a) => <Folding key={`${a.rule.id}/${a.subject}`} gap={8}><p className="flex gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a.message}</p></Folding>)}</AnimatePresence>
        <StaleNote conn={c} lastSeen={t.last_seen} />
        {!!config.data?.intent?.doc.feeder && <CareBar id={t.id} disabled={c.stale} compact />}
        <Equipment t={t} timed={(name) => windows(name).length > 0} under={(name) => (clock && windows(name).length > 0 ? <DayBar windows={windows(name)} sod={clock.sod} dow={clock.dow} clock={prefs.clock} /> : null)} />
        {names.length > 0 && !config.isPending && (
          <Link to={`/tanks/${t.id}/settings/schedule`} aria-label={`${timed ? 'Change' : 'Set'} times for ${t.name}`} className="flex min-h-9 w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground outline-none press hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60">
            <CalendarClock className="size-4" aria-hidden />{timed ? 'Change times' : 'No timers yet. Set times'}
          </Link>
        )}
        <div className="mt-auto flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{t.last_seen == null ? 'Never heard from' : `Updated ${ago(now - t.last_seen)}`}{t.state?.net?.rssi != null && !c.stale && ` · Wi-Fi ${t.state.net.rssi} dBm`}</span>
          <Link to={`/tanks/${t.id}`} aria-label={`Open ${t.name}`} className="press group/open flex min-h-9 items-center gap-1 rounded-md px-1 text-sm font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60">Open<ArrowRight className="size-4 transition-[translate] duration-150 ease-out group-hover/open:translate-x-0.5" aria-hidden /></Link>
        </div>
      </div>
    </article>
  )
}
