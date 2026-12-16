/** One tank on the overview: what it reads, its switches and what is wrong. Each tank shows only what it has. */
import { AlertTriangle, ArrowRight } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { readings } from '@/components/bits'
import { Equipment } from '@/components/Equipment'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { Water } from '@/components/Water'
import { photoUrl } from '@/lib/photo'
import { usePrefs } from '@/lib/prefs'
import { ago, connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

export function TankTile({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const c = connectivity(t, now), title = useId()
  return (
    <article aria-labelledby={title} className={cn('flex h-full min-w-0 flex-col overflow-hidden rounded-2xl bg-card shadow-surface ring-1 ring-foreground/6', !!t.alerts?.length && 'ring-2 ring-destructive/70')}>
      <Water relays={t.state?.relays} still={c.tone !== 'ok'} photo={photoUrl(t)} className="min-h-24 px-3 pt-3 pb-6">
        <div className="flex items-center justify-between gap-2">
          <h2 id={title} className="min-w-0 text-lg font-semibold break-words">{t.name}</h2>
          <span className="shrink-0 rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span>
        </div>
        <dl className="flex flex-wrap gap-x-5">
          {readings(t.state?.sensors, prefs.unit).map((r) => (
            <div key={r.key} className="flex items-baseline gap-1.5">
              <dt className="self-center text-sky-100/80"><r.Icon className="size-4" aria-hidden /><span className="sr-only">{r.short}</span></dt>
              <dd className="font-mono text-2xl font-semibold">{r.value}<span className="ml-1 text-xs font-normal text-sky-100/80">{r.unit}</span></dd>
            </div>
          ))}
        </dl>
      </Water>
      <div className="flex flex-1 flex-col gap-2 p-3">
        {t.alerts?.map((a) => <p key={`${a.rule.id}/${a.subject}`} className="flex gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a.message}</p>)}
        <StaleNote conn={c} lastSeen={t.last_seen} />
        <Equipment t={t} />
        <div className="mt-auto flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{t.last_seen == null ? 'Never heard from' : `Updated ${ago(now - t.last_seen)}`}{t.state?.net?.rssi != null && !c.stale && ` · Wi-Fi ${t.state.net.rssi} dBm`}</span>
          <Link to={`/tanks/${t.id}`} aria-label={`Open ${t.name}`} className="flex min-h-9 items-center gap-1 rounded-md px-1 text-sm font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/60">Open<ArrowRight className="size-4" aria-hidden /></Link>
        </div>
      </div>
    </article>
  )
}
