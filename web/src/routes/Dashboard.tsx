import { usePrefs } from '@/lib/prefs'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Circle, Database, Plus, XOctagon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { AddTank } from '@/components/AddTank'
import { Loading } from '@/components/bits'
import { Reveal } from '@/components/motion'
import { TankGrid } from '@/components/TankTile'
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
  const box = cn('flex min-h-14 items-center gap-3 rounded-2xl p-4 transition-colors duration-300', cls)
  return <div>{v.to ? <Link to={v.to} className={cn(box, 'press outline-none focus-visible:ring-3 focus-visible:ring-ring/60')}>{body}</Link> : <p className={box}>{body}</p>}</div>
}

/** First-run checklist; disappears once every step is done. */
function Setup({ steps, onAdd, onSkip }: { steps: ReturnType<typeof setupSteps>; onAdd: () => void; onSkip: () => void }) {
  return (
    <section aria-labelledby="setup" className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-surface">
      <div className="flex items-center justify-between gap-3"><h2 id="setup" className="text-lg font-semibold">Get set up</h2><Button variant="outline" onClick={onSkip}>Skip setup</Button></div>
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
  const qc = useQueryClient(), me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false })
  const skip = useMutation({                                   // kept by the hub, so every browser this user signs in on agrees
    mutationFn: api.skipSetup,
    onMutate: () => qc.setQueryData<Awaited<ReturnType<typeof api.me>>>(['me'], (m) => m && { ...m, setup_skipped: true }),
    onError: (e) => { toast.error(e.message); void qc.invalidateQueries({ queryKey: ['me'] }) },
  })
  const [prefs] = usePrefs()
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets }), about = useQuery({ queryKey: ['about'], queryFn: api.about })
  if (isPending) return <Loading as="overview" />
  if (error && !data) return (
    <div role="alert" className="flex flex-col items-start gap-3"><p className="text-destructive">Could not load tanks: {error.message}</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  const tanks = Object.values(data ?? {})
  const v = verdict(tanks, Date.now() / 1000, prefs.unit)
  const steps = setupSteps({ tanks: tanks.length, targets: targets.data?.targets.length ?? 0, downloaded: lastDownload() != null })
  const showSetup = me.data?.setup_skipped === false && steps.some((s) => !s.done) && !!targets.data
  const nudge = tanks.length > 0 && !(showSetup && lastDownload() == null) ? backupNudge(about.data, lastDownload(), Date.now() / 1000) : null     // the checklist already asks for a first download
  const online = tanks.filter((t) => t.status === 'online' || t.status === 'degraded').length
  const firing = tanks.reduce((n, t) => n + (t.alerts?.length ?? 0), 0)
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  const summary = [today, `${tanks.length} ${tanks.length === 1 ? 'tank' : 'tanks'}`, `${online} online`, firing ? `${firing} ${firing === 1 ? 'alert' : 'alerts'}` : 'no alerts']
    .map((part) => part.replaceAll(' ', '\u00a0')).join(', ')   // a line breaks between facts, never inside one
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Overview" actions={(tanks.length > 0 || !showSetup) ? <Button variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden />Add tank</Button> : undefined}>{tanks.length > 0 && summary}</PageHeader>
      {tanks.length > 0 && v && <Verdict v={v} />}
      {tanks.length > 0 && <TankGrid tanks={data!} />}
      {tanks.length > 0 && <p className="-mt-3 text-xs text-muted-foreground">A switch holds for 1 hour, then the tank goes back to its usual setting.</p>}
      {nudge && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-warning/10 p-3 text-sm"><Database className="size-4 shrink-0 text-warning" aria-hidden /><span className="flex-1">{nudge}</span><Link to="/settings/data" className="font-medium underline underline-offset-4">Back up</Link></p>}
      <Reveal show={showSetup} gap={24}><Setup steps={steps} onAdd={() => setAdding(true)} onSkip={() => skip.mutate()} /></Reveal>
      <AddTank open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
