/** One tank on the overview: what it reads, its switches, what comes next and what is wrong. Each tank shows only what it has. */
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, CalendarClock } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { readings } from '@/components/bits'
import { Equipment } from '@/components/Equipment'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { Water } from '@/components/Water'
import { api } from '@/lib/api'
import { photoUrl } from '@/lib/photo'
import { usePrefs } from '@/lib/prefs'
import { nextChangeText } from '@/lib/present'
import { tankNow } from '@/lib/schedule'
import { ago, connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

export function TankTile({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const config = useQuery({ queryKey: ['config', t.id], queryFn: () => api.config(t.id) })
  const c = connectivity(t, now), title = useId()
  const clock = t.state?.time.trusted ? tankNow(t.state.time.local, now * 1000) : null
  const next = clock ? (config.data?.intent?.doc.relays ?? []).flatMap((r) => {
    const text = nextChangeText(r.schedule?.windows ?? null, clock.sod, clock.dow, prefs.clock)
    return text ? [`${r.name.charAt(0).toUpperCase()}${r.name.slice(1).replaceAll('_', ' ')} ${text.replace('Next: ', '')}`] : []
  }) : []
  return (
    <article aria-labelledby={title} className={cn('flex h-full min-w-0 flex-col overflow-hidden rounded-2xl bg-card shadow-surface ring-1 ring-foreground/6', !!t.alerts?.length && 'ring-2 ring-destructive/70')}>
      <Water relays={t.state?.relays} still={c.tone !== 'ok'} photo={photoUrl(t)} className="flex min-h-36 flex-col justify-between gap-3 p-4 pb-8">
        <div className="flex items-start justify-between gap-2"><h2 id={title} className="min-w-0 text-xl font-semibold break-words">{t.name}</h2><span className="rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span></div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2">
          {readings(t.state?.sensors, prefs.unit).map((r) => (
            <div key={r.key}>
              <dt className="flex items-center gap-1 text-xs text-sky-100/80"><r.Icon className="size-3.5" aria-hidden />{r.short}</dt>
              <dd className="font-mono text-3xl font-semibold">{r.value}<span className="ml-1 text-sm font-normal text-sky-100/80">{r.unit}</span></dd>
            </div>
          ))}
        </dl>
      </Water>
      <div className="flex flex-1 flex-col gap-3 p-4">
        {t.alerts?.map((a) => <p key={`${a.rule.id}/${a.subject}`} className="flex gap-2 rounded-lg bg-destructive/10 p-2.5 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a.message}</p>)}
        <StaleNote conn={c} lastSeen={t.last_seen} />
        <Equipment t={t} />
        <p className="flex items-start gap-2 text-sm text-muted-foreground"><CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />{next.length ? next.join(' · ') : 'Nothing scheduled'}</p>
        <div className="mt-auto flex items-center justify-between gap-3 border-t pt-2 text-xs text-muted-foreground">
          <span>{t.last_seen == null ? 'Never heard from' : `Updated ${ago(now - t.last_seen)}`}{t.state?.net?.rssi != null && !c.stale && ` · Wi-Fi ${t.state.net.rssi} dBm`}</span>
          <Link to={`/tanks/${t.id}`} aria-label={`Open ${t.name}`} className="flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60">Open<ArrowRight className="size-4" aria-hidden /></Link>
        </div>
      </div>
    </article>
  )
}
