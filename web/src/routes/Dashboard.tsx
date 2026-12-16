import { usePrefs } from '@/lib/prefs'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, CheckCircle2, Circle, Database, Plus, XOctagon, Fish } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AddTank } from '@/components/AddTank'
import { Loading, readings } from '@/components/bits'
import { RELAY_ICON } from '@/components/icons'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { PageHeader } from '@/components/PageHeader'
import { Water } from '@/components/Water'
import { photoUrl } from '@/lib/photo'
import { Activity } from '@/components/Activity'
import { Overview } from '@/components/Overview'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { backupNudge, lastDownload, setupSteps } from '@/lib/settings'
import { relayKind, verdict } from '@/lib/present'
import { connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

const VERDICT = { ok: [CheckCircle2, 'bg-success/10 text-success'], warn: [AlertTriangle, 'bg-warning/15 text-warning'], bad: [XOctagon, 'bg-destructive/10 text-destructive'] } as const

/** One sentence answering "is everything OK?"; a problem links to where it can be dealt with. */
function Verdict({ v }: { v: NonNullable<ReturnType<typeof verdict>> }) {
  const [Icon, cls] = VERDICT[v.tone]
  const body = <><Icon className="size-6 shrink-0" aria-hidden /><span className="text-lg font-medium">{v.text}</span></>
  const box = cn('flex min-h-14 items-center gap-3 rounded-2xl p-4', cls)
  return <div>{v.to ? <Link to={v.to} className={cn(box, 'outline-none focus-visible:ring-3 focus-visible:ring-ring/60')}>{body}</Link> : <p className={box}>{body}</p>}</div>
}

const SKIP = 'tankctl-setup-skipped'

/** First-run checklist; disappears once every step is done. */
function Setup({ steps, onAdd, onSkip }: { steps: ReturnType<typeof setupSteps>; onAdd: () => void; onSkip: () => void }) {
  return (
    <section aria-labelledby="setup" className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/10">
      <div className="flex items-center justify-between gap-3"><h2 id="setup" className="text-lg font-semibold">Get set up</h2><Button variant="ghost" onClick={onSkip}>Skip setup</Button></div>
      <ol className="flex flex-col gap-1">
        {steps.map((s) => (
          <li key={s.key} className="flex min-h-11 items-center gap-3">
            {s.done ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <Circle className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
            <span className={cn('flex-1', s.done && 'text-muted-foreground line-through')}>{s.label}{s.done && <span className="sr-only"> (done)</span>}</span>
            {!s.done && (s.to ? <Button asChild variant="outline"><Link to={s.to}>Open</Link></Button> : <Button onClick={onAdd}><Plus aria-hidden />Add tank</Button>)}
          </li>
        ))}
      </ol>
    </section>
  )
}

function TankCard({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const c = connectivity(t, Date.now() / 1000)
  return (
    <Link to={`/tanks/${t.id}`} className="group block h-full rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
      <Card className={cn('h-full gap-0 rounded-2xl py-0 transition duration-300 group-hover:ring-primary/60 motion-safe:group-hover:-translate-y-1', !!t.alerts?.length && 'ring-destructive/70')}>
        <Water relays={t.state?.relays} still={c.tone !== 'ok'} photo={photoUrl(t)} className="flex min-h-44 flex-col justify-between gap-4 p-5 pb-9">
          <div className="flex items-start justify-between gap-2"><h2 className="min-w-0 break-words text-2xl font-semibold">{t.name}</h2><span className="rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span></div>
          <dl className="flex flex-wrap gap-8">
            {readings(t.state?.sensors, prefs.unit).map((r) => (
              <div key={r.key}>
                <dt className="flex items-center gap-1 text-sm text-sky-100/80"><r.Icon className="size-4" aria-hidden />{r.short}</dt>
                <dd className="font-mono text-5xl font-semibold tabular-nums">{r.value}<span className="ml-1 text-base font-normal text-sky-100/80">{r.unit}</span></dd>
              </div>
            ))}
          </dl>
        </Water>
        <CardContent className="flex flex-1 flex-col gap-3 p-5">
          <StaleNote conn={c} lastSeen={t.last_seen} />
          <ul className="flex flex-wrap gap-2" aria-label="Relays">
            {Object.entries(t.state?.relays ?? {}).map(([n, r]) => {
              const Icon = RELAY_ICON[relayKind(n)]
              return (
                <li key={n} className={cn('flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium capitalize ring-1', r.latched ? 'bg-destructive/10 text-destructive ring-destructive/30' : r.on ? 'bg-success/12 text-success ring-success/30' : 'bg-muted text-muted-foreground ring-transparent')}>
                  <Icon className={cn('size-4', r.on && relayKind(n) === 'pump' && 'sway')} aria-hidden />{n.replaceAll('_', ' ')} {r.latched ? 'cut off' : r.on ? 'on' : 'off'}{r.override ? ' · manual' : ''}
                </li>
              )
            })}
          </ul>
          {(c.detail || c.reasons.length > 0) && <p className="text-sm text-muted-foreground first-letter:uppercase">{c.detail ?? c.reasons.join(' · ')}</p>}
          <p className="mt-auto flex items-center gap-1 text-sm font-medium text-primary" aria-hidden>Open tank<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" /></p>
        </CardContent>
      </Card>
    </Link>
  )
}

export function Dashboard() {
  const { data, isPending, error, refetch } = useTanks()
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [skipped, setSkipped] = useState(() => localStorage.getItem(SKIP) === '1')
  const [prefs] = usePrefs()
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets }), about = useQuery({ queryKey: ['about'], queryFn: api.about })
  if (isPending) return <Loading />
  if (error && !data) return (
    <div role="alert" className="flex flex-col items-start gap-3"><p className="text-destructive">Could not load tanks: {error.message}</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  const tanks = Object.values(data ?? {})
  const shown = tanks.find((t) => t.id === picked) ?? tanks[0]
  const v = verdict(tanks, Date.now() / 1000, prefs.unit)
  const steps = setupSteps({ tanks: tanks.length, targets: targets.data?.targets.length ?? 0, downloaded: lastDownload() != null })
  const showSetup = !skipped && steps.some((s) => !s.done) && !!targets.data
  const nudge = tanks.length > 0 && !(showSetup && lastDownload() == null) ? backupNudge(about.data, lastDownload(), Date.now() / 1000) : null     // the checklist already asks for a first download
  return (
    <div className="flex flex-col gap-6">
      <PageHeader Icon={Fish} title="Overview" actions={(tanks.length > 0 || !showSetup) ? <Button variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden />Add tank</Button> : undefined} />
      {tanks.length > 0 && v && <Verdict v={v} />}
      {nudge && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-warning/10 p-3 text-sm"><Database className="size-4 shrink-0 text-warning" aria-hidden /><span className="flex-1">{nudge}</span><Link to="/settings#data" className="font-medium underline underline-offset-4">Back up</Link></p>}
      {tanks.length > 1 && <ul className="enter-list grid gap-5 md:grid-cols-2 xl:grid-cols-3">{tanks.map((t) => <li key={t.id}><TankCard t={t} /></li>)}</ul>}
      {tanks.length > 1 && (
        <div role="radiogroup" aria-label="Tank shown below" className="flex w-fit flex-wrap gap-1 rounded-xl bg-muted p-1">
          {tanks.map((t) => (
            <label key={t.id} className={cn('flex min-h-11 cursor-pointer items-center rounded-lg px-4 text-sm font-medium has-focus-visible:ring-3 has-focus-visible:ring-ring/60', t.id === shown?.id ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
              <input type="radio" name="shown-tank" className="sr-only" checked={t.id === shown?.id} onChange={() => setPicked(t.id)} />{t.name}
            </label>
          ))}
        </div>
      )}
      {shown && <Overview key={shown.id} t={shown} />}
      {showSetup && <Setup steps={steps} onAdd={() => setAdding(true)} onSkip={() => { localStorage.setItem(SKIP, '1'); setSkipped(true) }} />}
      {tanks.length === 1 && <Activity id={tanks[0].id} />}
      <AddTank open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
