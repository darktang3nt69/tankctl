import { hhmm, toUnit, unitLabel, usePrefs } from '@/lib/prefs'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, LineChart, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { fitted, Loading, readings, Trend } from '@/components/bits'
import { CareBar } from '@/components/CareBar'
import { TempBand } from '@/components/TempBand'
import { tempLimits } from '@/lib/band'
import { RelayCard, type RelayPlan } from '@/components/RelayCard'
import { StaleNote, StatusBadge } from '@/components/StatusBadge'
import { StatTiles } from '@/components/widgets'
import { Water } from '@/components/Water'
import { WeekSummary } from '@/components/WeekSummary'
import { photoUrl } from '@/lib/photo'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { Activity } from '@/components/Activity'
import type { Tanks } from '@/lib/live'
import { useTanks } from '@/lib/live-provider'
import { trend } from '@/lib/present'
import { nextEdge, tankNow } from '@/lib/schedule'
import { connectivity, dayLabel, uptimeNow } from '@/lib/status'
import { cn } from '@/lib/utils'

const label = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')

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
    mutationFn: ({ run }: { relay: string; done: string; run: () => Promise<unknown>; undo?: string }) => run(),
    onSuccess: (_d, { done, undo }) => toast.success(done, undo ? { action: { label: 'Undo', onClick: () => { api.cancel(id, undo).then(() => void qc.invalidateQueries({ queryKey: ['tanks'] }), fail) } } } : undefined),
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
      <Water relays={t.state?.relays} still={!usable} photo={photoUrl(t)} className="rounded-2xl p-5 pb-12 shadow-surface sm:p-7 sm:pb-14">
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

      {t.alerts?.map((a) => (
        <div key={`${a.rule.id}/${a.subject}`} role="alert" className="flex gap-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{a.message}</div>
      ))}
      {t.drift === 'device_ahead' && (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl bg-warning/15 p-4 text-sm">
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
        {!usable && !t.cached && <p className="rounded-2xl bg-warning/10 p-3 text-sm">The buttons are off because the hub cannot reach this tank. Check that the board has power and Wi-Fi.</p>}
        {relays.length === 0 ? <p className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">No settings on this device yet, so there is nothing to control.</p> : (
          <div className="enter-list grid gap-4 sm:grid-cols-2">
            {relays.map(([name, relay]) => (
              <RelayCard key={name} name={name} relay={relay} plan={plan(name)} now={now} disabled={!usable} busy={!!t.pending?.[name]}
                onOverride={(state, ttl) => command.mutate({ relay: name, done: `${label(name)} forced ${state}`, undo: name, run: () => api.override(id, name, state, ttl) })}
                onCancel={() => command.mutate({ relay: name, done: `${label(name)}: override cancelled`, run: () => api.cancel(id, name) })}
                onRearm={() => command.mutate({ relay: name, done: `${label(name)} re-armed`, run: () => api.rearm(id, name) })} />
            ))}
          </div>
        )}
      {usable && (
        <StatTiles rssi={t.state?.net?.rssi} uptime={uptimeNow(t.state, Date.now() / 1000)}
          next={edge ? `${label(edge.name)} ${edge.on ? 'on' : 'off'} ${hhmm(edge.at, prefs.clock)}` : null}
          lastFed={fed ? `${dayLabel(fed.t, Date.now())} ${new Date(fed.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : null} />
      )}
      </section>

      <div className="flex flex-col gap-6">
        <WeekSummary id={id} />
        <Activity id={id} />
      </div>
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
