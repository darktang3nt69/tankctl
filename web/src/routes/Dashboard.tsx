import { usePrefs } from '@/lib/prefs'
import { AlertTriangle, CheckCircle2, Fish, Plus, XOctagon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AddTank } from '@/components/AddTank'
import { Loading, readings } from '@/components/bits'
import { RELAY_ICON } from '@/components/icons'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useTanks } from '@/lib/live-provider'
import { relayKind, verdict } from '@/lib/present'
import { connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

const VERDICT = { ok: [CheckCircle2, 'bg-success/10 text-success'], warn: [AlertTriangle, 'bg-warning/15 text-warning'], bad: [XOctagon, 'bg-destructive/10 text-destructive'] } as const

/** One sentence answering "is everything OK?"; a problem links to where it can be dealt with. */
function Verdict({ v }: { v: NonNullable<ReturnType<typeof verdict>> }) {
  const [Icon, cls] = VERDICT[v.tone]
  const body = <><Icon className="size-6 shrink-0" aria-hidden /><span className="text-lg font-medium">{v.text}</span></>
  const box = cn('flex min-h-14 items-center gap-3 rounded-xl p-4', cls)
  return <div>{v.to ? <Link to={v.to} className={cn(box, 'outline-none focus-visible:ring-3 focus-visible:ring-ring/60')}>{body}</Link> : <p className={box}>{body}</p>}</div>
}

function TankCard({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const c = connectivity(t, Date.now() / 1000)
  return (
    <Link to={`/tanks/${t.id}`} className="block h-full rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
      <Card className={cn('h-full py-0 transition-shadow duration-200 hover:ring-foreground/30', !!t.alerts?.length && 'ring-destructive/70')}>
        <CardContent className="flex h-full flex-col gap-4 p-4">
          <div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words text-lg font-semibold">{t.name}</h2><StatusBadge conn={c} /></div>
          <dl className={cn('grid grid-cols-2 gap-3', c.stale && 'opacity-60')}>
            {readings(t.state?.sensors, prefs.unit).map((r) => (
              <div key={r.key}>
                <dt className="flex items-center gap-1 text-sm text-muted-foreground"><r.Icon className="size-4" aria-hidden />{r.short}</dt>
                <dd className="font-mono text-2xl font-semibold tabular-nums">{r.value}<span className="ml-1 text-sm font-normal text-muted-foreground">{r.unit}</span></dd>
              </div>
            ))}
          </dl>
          <ul className="mt-auto flex flex-wrap gap-2" aria-label="Relays">
            {Object.entries(t.state?.relays ?? {}).map(([n, r]) => {
              const Icon = RELAY_ICON[relayKind(n)]
              return (
                <li key={n} className={cn('flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm capitalize', r.latched ? 'bg-destructive/10 text-destructive' : r.on ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground')}>
                  <Icon className="size-4" aria-hidden />{n.replaceAll('_', ' ')} {r.latched ? 'cut off' : r.on ? 'on' : 'off'}{r.override ? ' · manual' : ''}
                </li>
              )
            })}
          </ul>
          {(c.detail || c.reasons.length > 0) && <p className="text-sm text-muted-foreground first-letter:uppercase">{c.detail ?? c.reasons.join(' · ')}</p>}
        </CardContent>
      </Card>
    </Link>
  )
}

export function Dashboard() {
  const { data, isPending, error, refetch } = useTanks()
  const [adding, setAdding] = useState(false)
  const [prefs] = usePrefs()
  if (isPending) return <Loading />
  if (error && !data) return (
    <div role="alert" className="flex flex-col items-start gap-3"><p className="text-destructive">Could not load tanks: {error.message}</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  const tanks = Object.values(data ?? {})
  const v = verdict(tanks, Date.now() / 1000, prefs.unit)
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Overview</h1>
        {tanks.length > 0 && <Button variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden />Add tank</Button>}
      </div>
      {tanks.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-10 text-center">
          <Fish className="size-10 text-muted-foreground" aria-hidden />
          <div><h2 className="text-lg font-semibold">No tanks yet</h2><p className="text-sm text-muted-foreground">Add your first device to see readings and control it here.</p></div>
          <Button size="lg" onClick={() => setAdding(true)}><Plus aria-hidden />Add tank</Button>
        </div>
      ) : (
        <>
          {v && <Verdict v={v} />}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{tanks.map((t) => <li key={t.id}><TankCard t={t} /></li>)}</ul>
        </>
      )}
      <AddTank open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
