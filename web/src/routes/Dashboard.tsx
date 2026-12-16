import { usePrefs } from '@/lib/prefs'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Circle, Database, Plus, XOctagon, Fish } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AddTank } from '@/components/AddTank'
import { Loading } from '@/components/bits'
import { TankTile } from '@/components/TankTile'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { backupNudge, lastDownload, setupSteps } from '@/lib/settings'
import { verdict } from '@/lib/present'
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

export function Dashboard() {
  const { data, isPending, error, refetch } = useTanks()
  const [adding, setAdding] = useState(false)
  const [skipped, setSkipped] = useState(() => localStorage.getItem(SKIP) === '1')
  const [prefs] = usePrefs()
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets }), about = useQuery({ queryKey: ['about'], queryFn: api.about })
  if (isPending) return <Loading />
  if (error && !data) return (
    <div role="alert" className="flex flex-col items-start gap-3"><p className="text-destructive">Could not load tanks: {error.message}</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  const tanks = Object.values(data ?? {})
  const v = verdict(tanks, Date.now() / 1000, prefs.unit)
  const steps = setupSteps({ tanks: tanks.length, targets: targets.data?.targets.length ?? 0, downloaded: lastDownload() != null })
  const showSetup = !skipped && steps.some((s) => !s.done) && !!targets.data
  const nudge = tanks.length > 0 && !(showSetup && lastDownload() == null) ? backupNudge(about.data, lastDownload(), Date.now() / 1000) : null     // the checklist already asks for a first download
  const online = tanks.filter((t) => t.status === 'online' || t.status === 'degraded').length
  const firing = tanks.reduce((n, t) => n + (t.alerts?.length ?? 0), 0)
  const summary = `${tanks.length} ${tanks.length === 1 ? 'tank' : 'tanks'} · ${online} online · ${firing ? `${firing} ${firing === 1 ? 'alert' : 'alerts'}` : 'no alerts'}`
  return (
    <div className="flex flex-col gap-6">
      <PageHeader Icon={Fish} title="Overview">{tanks.length > 0 && summary}</PageHeader>
      {tanks.length > 0 && v && <Verdict v={v} />}
      {nudge && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-warning/10 p-3 text-sm"><Database className="size-4 shrink-0 text-warning" aria-hidden /><span className="flex-1">{nudge}</span><Link to="/settings#data" className="font-medium underline underline-offset-4">Back up</Link></p>}
      {(tanks.length > 0 || !showSetup) && (
        <ul aria-label="Your tanks" className="enter-list grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-4">
          {tanks.map((t) => <li key={t.id}><TankTile t={t} /></li>)}
          <li>
            <button type="button" onClick={() => setAdding(true)} className="flex h-full min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed text-sm font-medium text-muted-foreground transition-colors outline-none hover:border-primary/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60">
              <Plus className="size-6" aria-hidden />Add tank
            </button>
          </li>
        </ul>
      )}
      {tanks.length > 0 && <p className="text-sm text-muted-foreground">A switch holds for 1 hour, then the schedule takes over.</p>}
      {showSetup && <Setup steps={steps} onAdd={() => setAdding(true)} onSkip={() => { localStorage.setItem(SKIP, '1'); setSkipped(true) }} />}
      <AddTank open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
