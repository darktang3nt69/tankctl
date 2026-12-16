import { hhmm, toUnit, unitLabel, usePrefs } from '@/lib/prefs'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, History as HistoryIcon, LineChart, NotebookPen, SlidersHorizontal, Trash2, XOctagon } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AddNote } from '@/components/AddNote'
import { fitted, Loading, readings, Trend } from '@/components/bits'
import { CareBar } from '@/components/CareBar'
import { TempBand } from '@/components/TempBand'
import { tempLimits } from '@/lib/band'
import { RelayCard, type RelayPlan } from '@/components/RelayCard'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { StatTiles } from '@/components/widgets'
import { Water } from '@/components/Water'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { eventIcon } from '@/lib/event-icons'
import type { Tanks } from '@/lib/live'
import { useTanks } from '@/lib/live-provider'
import { describeEvent, trend } from '@/lib/present'
import { nextEdge, tankNow } from '@/lib/schedule'
import { connectivity, dayLabel } from '@/lib/status'
import { cn } from '@/lib/utils'

const label = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')
const TONE = { normal: 'bg-primary/12 text-primary', warning: 'bg-warning/15 text-warning', critical: 'bg-destructive/15 text-destructive' }

function Activity({ id }: { id: string }) {
  const events = useQuery({ queryKey: ['events', id], queryFn: () => api.events(id) })
  const [prefs] = usePrefs()
  const qc = useQueryClient()
  const [noting, setNoting] = useState(false)
  const drop = useMutation({ mutationFn: (note: number) => api.delNote(id, note), onSettled: () => void qc.invalidateQueries({ queryKey: ['events', id] }), onError: (e) => toast.error(e.message) })
  return (
    <section aria-labelledby="activity">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 id="activity" className="flex items-center gap-2 text-lg font-semibold"><HistoryIcon className="size-5 text-muted-foreground" aria-hidden />Activity</h2><Button variant="outline" onClick={() => setNoting(true)}><NotebookPen aria-hidden />Add note</Button></div>
      <AddNote tankId={id} open={noting} onClose={() => setNoting(false)} />
      {events.data?.events.length ? (
        <div tabIndex={0} role="region" aria-label="Activity list" className="max-h-[32rem] overflow-y-auto overscroll-contain rounded-2xl bg-card shadow-surface ring-1 ring-foreground/10 outline-none [scrollbar-width:thin] focus-visible:ring-3 focus-visible:ring-ring/60">
        <ol className="enter-list">
          {events.data.events.map((e, i, all) => {
            const d = describeEvent(e), Icon = d.tone === 'critical' ? XOctagon : eventIcon(e.type, e.data), day = dayLabel(e.t, Date.now()), head = i === 0 || day !== dayLabel(all[i - 1].t, Date.now())
            return (
              <Fragment key={e.id}>
              {head && <li className="sticky top-0 z-10 bg-muted px-4 py-1.5 text-xs font-medium text-muted-foreground">{day}</li>}
              <li className="relative flex items-start gap-3 px-4 py-3 transition-colors before:absolute before:top-11 before:-bottom-1 before:left-8 before:w-px before:bg-border last:before:hidden hover:bg-muted/50">
                <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', TONE[d.tone])}><Icon className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{d.title}</p>{d.detail && <p className="text-sm text-muted-foreground">{d.detail}</p>}</div>
                <time className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground" dateTime={e.t}>{new Date(e.t).toLocaleTimeString([], { hour: prefs.clock === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: prefs.clock === '12h' ? 'h12' : 'h23' }).toLowerCase()}</time>
                {e.type === 'note' && <Button variant="ghost" size="icon" className="-my-2" aria-label={`Delete note: ${d.title}`} disabled={drop.isPending} onClick={() => drop.mutate(e.id)}><Trash2 className="size-4" aria-hidden /></Button>}
              </li>
              </Fragment>
            )
          })}
        </ol>
        </div>
      ) : <p className="text-sm text-muted-foreground">{events.isPending ? 'Loading…' : events.isError ? 'Could not load the activity.' : 'Nothing has happened yet.'}</p>}
    </section>
  )
}

export function Tank() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const [prefs] = usePrefs()
  const tanks = useTanks()
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.config(id) })
  const [confirming, setConfirming] = useState(false)
  const history = useQuery({ queryKey: ['history', id], queryFn: () => api.history(id, Math.floor(Date.now() / 1000) - 86400), refetchInterval: 60_000 })
  const t = tanks.data?.[id]
  const events = useQuery({ queryKey: ['events', id], queryFn: () => api.events(id) })
  const fail = (e: Error) => toast.error(e.message)

  const setPending = (relay: string, on: boolean) =>
    qc.setQueryData<Tanks>(['tanks'], (old) => old?.[id] && { ...old, [id]: { ...old[id], pending: { ...old[id].pending, [relay]: on } } })
  const command = useMutation({
    mutationFn: ({ run }: { relay: string; done: string; run: () => Promise<unknown> }) => run(),
    onSuccess: (_d, { done }) => toast.success(done),
    onMutate: ({ relay }) => setPending(relay, true),                  // "pending", never an optimistic relay state (principle 9)
    onSettled: (_d, _e, { relay }) => { setPending(relay, false); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
    onError: fail,
  })
  const resolve = useMutation({
    mutationFn: (how: 'adopt' | 'overwrite') => api[how](id),
    onSuccess: () => { setConfirming(false); void qc.invalidateQueries({ queryKey: ['config', id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
    onError: fail,
  })

  if (tanks.isPending) return <Loading />
  if (tanks.isError && !t) return <p role="alert" className="text-destructive">Could not load this tank.</p>
  if (!t) return <p>Unknown tank. <Link className="underline" to="/">Back to overview</Link></p>
  const c = connectivity(t, Date.now() / 1000)
  const usable = t.status === 'online' || t.status === 'degraded'
  const plan = (relay: string): RelayPlan => {
    const r = config.data?.intent?.doc.relays.find((x) => x.name === relay)
    return { windows: r?.schedule?.windows ?? null, defaultState: r?.default_state ?? 'off' }
  }
  const now = () => (t.state?.time.trusted ? tankNow(t.state.time.local, Date.now()) : null)
  const relays = Object.entries(t.state?.relays ?? {})
  const clock = now()
  const edge = clock ? relays.flatMap(([name]) => { const e = nextEdge(plan(name).windows ?? [], clock.sod, clock.dow); return e ? [{ name, ...e }] : [] }).sort((a, b) => a.inMin - b.inMin)[0] : undefined
  const fed = events.data?.events.find((e) => e.type === 'fed')
  const note = [c.detail ?? c.reasons.join(' · '), c.stale && 'readings may be out of date'].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col gap-6">
      <Water relays={t.state?.relays} still={!usable} className="rounded-2xl p-5 pb-12 shadow-surface sm:p-7 sm:pb-14">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 break-words text-4xl font-semibold">{t.name}</h1>
          <span className="rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span>
          {t.config && <span className={cn('rounded-full bg-card px-2.5 py-1 text-sm', t.config.phase === 'rejected' ? 'text-destructive' : 'text-muted-foreground')}>{t.config.phase === 'rejected' ? 'Device rejected the settings' : `Settings ${t.config.phase}`}</span>}
          <div className="flex w-full flex-wrap gap-2 text-foreground sm:ml-auto sm:w-auto *:bg-card! *:shadow-md">
            <Button asChild variant="outline"><Link to={`/tanks/${id}/history`}><LineChart aria-hidden />History</Link></Button>
            {config.data && <Button asChild variant="outline"><Link to={`/tanks/${id}/schedule`}><CalendarClock aria-hidden />{config.data.intent ? 'Schedule and pins' : 'Set up this tank'}</Link></Button>}
          </div>
        </div>
        {note && <p className="mt-2 text-sm text-sky-100/80 first-letter:uppercase">{note}</p>}
      </Water>

      {usable && (
        <StatTiles rssi={t.state?.net?.rssi} uptime={t.state?.uptime_s}
          next={edge ? `${label(edge.name)} ${edge.on ? 'on' : 'off'} ${hhmm(edge.at, prefs.clock)}` : null}
          lastFed={fed ? `${dayLabel(fed.t, Date.now())} ${new Date(fed.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : null} />
      )}

      {t.alerts?.map((a) => (
        <div key={`${a.rule.id}/${a.subject}`} role="alert" className="flex gap-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a.message}</div>
      ))}
      {t.drift === 'device_ahead' && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl bg-warning/15 p-4 text-sm">
          <p className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />The device has newer settings (revision {config.data?.device_rev}) than the hub. Nothing is overwritten until you choose.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate('adopt')}>Keep the device's settings</Button>
            <Button variant="destructive" disabled={resolve.isPending} onClick={() => setConfirming(true)}>Use the hub's settings</Button>
          </div>
        </div>
      )}

      <StaleNote conn={c} lastSeen={t.last_seen} className="rounded-lg bg-warning/10 p-3" />
      {(fitted(t.state?.sensors, 'water_temp') || fitted(t.state?.sensors, 'tds')) && (
      <section aria-label="Readings" className={cn('grid gap-6 border-b pb-6', fitted(t.state?.sensors, 'water_temp') && fitted(t.state?.sensors, 'tds') && 'sm:grid-cols-[3fr_2fr]')}>
        {fitted(t.state?.sensors, 'water_temp') && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm text-muted-foreground">Water temperature</h2>
          <TempBand value={t.state?.sensors?.water_temp?.valid ? (t.state.sensors.water_temp.value ?? null) : null} limits={tempLimits(rules.data?.rules ?? [], id)} unit={prefs.unit} />
          <Trend className="self-end" data={trend(history.data?.samples ?? [], 'water_temp', (c) => toUnit(c, prefs.unit))} unit={unitLabel(prefs.unit)} />
        </div>
        )}
        {fitted(t.state?.sensors, 'tds') && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm text-muted-foreground">TDS</h2>
          <p className="font-mono text-3xl font-semibold tabular-nums">{readings(t.state?.sensors, prefs.unit).find((r) => r.key === 'tds')?.value}<span className="ml-1 text-base font-normal text-muted-foreground">ppm</span></p>
          <Trend className="self-start" data={trend(history.data?.samples ?? [], 'tds')} unit="ppm" />
        </div>
        )}
      </section>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-labelledby="controls" className="flex flex-col gap-4">
        <CareBar id={id} disabled={!usable} />
        <h2 id="controls" className="flex items-center gap-2 text-lg font-semibold"><SlidersHorizontal className="size-5 text-muted-foreground" aria-hidden />Controls</h2>
        {relays.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No settings on this device yet, so there is nothing to control.</p> : (
          <div className="enter-list grid gap-4 sm:grid-cols-2">
            {relays.map(([name, relay]) => (
              <RelayCard key={name} name={name} relay={relay} plan={plan(name)} now={now} disabled={!usable} busy={!!t.pending?.[name]}
                onOverride={(state, ttl) => command.mutate({ relay: name, done: `${label(name)} forced ${state}`, run: () => api.override(id, name, state, ttl) })}
                onCancel={() => command.mutate({ relay: name, done: `${label(name)}: override cancelled`, run: () => api.cancel(id, name) })}
                onRearm={() => command.mutate({ relay: name, done: `${label(name)} re-armed`, run: () => api.rearm(id, name) })} />
            ))}
          </div>
        )}
      </section>

      <Activity id={id} />
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader><DialogTitle>Replace the device's settings?</DialogTitle><DialogDescription>Changes made directly on the device will be replaced with the hub version.</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="lg" variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button size="lg" variant="destructive" disabled={resolve.isPending} onClick={() => resolve.mutate('overwrite')}>Yes, replace them</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
