import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { RelayCard, type RelayPlan } from '@/components/RelayCard'
import { StatusBadge } from '@/components/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import type { Tanks } from '@/lib/live'
import { tankNow } from '@/lib/schedule'
import { connectivity, type Sensor, type TankView } from '@/lib/status'

const nowSec = () => Date.now() / 1000
const fail = (e: Error) => toast.error(e.message)
const reading = (s?: Sensor, unit = '') => (s?.valid && s.value != null ? `${s.value.toFixed(1)}${unit}` : '—')

export function Login() {
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const login = useMutation({ mutationFn: () => api.login('admin', password), onSuccess: () => qc.invalidateQueries({ queryKey: ['me'] }), onError: fail })
  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-4 p-4">
      <h1 className="text-xl">TankCtl</h1>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); login.mutate() }}>
        <Label htmlFor="pw">Admin password</Label>
        <Input id="pw" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button size="lg" type="submit" disabled={!password || login.isPending}>Sign in</Button>
      </form>
    </main>
  )
}

function Readings({ t }: { t: TankView }) {
  return (
    <dl className="flex gap-6">
      <div><dt className="text-xs text-muted-foreground">Water temp</dt><dd className="text-2xl tabular-nums">{reading(t.state?.sensors?.water_temp, '°C')}</dd></div>
      <div><dt className="text-xs text-muted-foreground">TDS</dt><dd className="text-2xl tabular-nums">{reading(t.state?.sensors?.tds, ' ppm')}</dd></div>
    </dl>
  )
}

export function Dashboard() {
  const { data, isPending, error } = useTanks()
  const qc = useQueryClient()
  const add = useMutation({ mutationFn: api.addTank, onSuccess: () => qc.invalidateQueries({ queryKey: ['tanks'] }), onError: fail })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = e.currentTarget, v = Object.fromEntries(new FormData(f)) as { id: string; name: string; address: string; token: string }
    add.mutate(v, { onSuccess: () => f.reset() })
  }
  if (isPending) return <p className="text-muted-foreground">Loading…</p>
  if (error) return <p role="alert" className="text-destructive">Could not load tanks: {error.message}</p>
  const tanks = Object.values(data)
  return (
    <div className="flex flex-col gap-6">
      {tanks.length === 0 && <p className="text-muted-foreground">No tanks yet. Add one below.</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-live="polite">
        {tanks.map((t) => {
          const c = connectivity(t, nowSec())
          return (
            <li key={t.id}>
              <Link to={`/tanks/${t.id}`} className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50">
                <Card><CardContent className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2"><h2 className="text-base">{t.name}</h2><StatusBadge conn={c} /></div>
                  <Readings t={t} />
                  <div className="flex flex-wrap gap-1">
                    {Object.entries(t.state?.relays ?? {}).map(([n, r]) => (
                      <Badge key={n} variant={r.latched ? 'destructive' : r.on ? 'default' : 'outline'}>{n} {r.latched ? 'cut off' : r.on ? 'on' : 'off'}{r.override ? ' · override' : ''}</Badge>
                    ))}
                  </div>
                  {(c.detail || c.reasons.length > 0) && <p className="text-sm text-muted-foreground">{c.detail ?? c.reasons.join(' · ')}</p>}
                  {t.alerts?.map((a) => <p key={`${a.rule.id}/${a.subject}`} className="text-sm text-destructive">{a.message}</p>)}
                </CardContent></Card>
              </Link>
            </li>
          )
        })}
      </ul>
      <details className="max-w-md">
        <summary className="cursor-pointer text-sm">Add a tank</summary>
        <form className="mt-3 flex flex-col gap-2" onSubmit={submit}>
          {([['id', 'Device id', 'tank1'], ['name', 'Name', 'Living room'], ['address', 'Address', 'http://192.168.1.50'], ['token', 'Device token', '']] as const).map(([k, label, ph]) => (
            <div key={k} className="flex flex-col gap-1">
              <Label htmlFor={`add-${k}`}>{label}</Label>
              <Input id={`add-${k}`} name={k} placeholder={ph} required type={k === 'token' ? 'password' : 'text'} />
            </div>
          ))}
          <Button type="submit" size="lg" disabled={add.isPending}>Add tank</Button>
        </form>
      </details>
    </div>
  )
}

export function Tank() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const tanks = useTanks()
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.config(id) })
  const events = useQuery({ queryKey: ['events', id], queryFn: () => api.events(id) })
  const t = tanks.data?.[id]

  const setPending = (relay: string, on: boolean) =>
    qc.setQueryData<Tanks>(['tanks'], (old) => old?.[id] && { ...old, [id]: { ...old[id], pending: { ...old[id].pending, [relay]: on } } })
  const command = useMutation({
    mutationFn: ({ run }: { relay: string; run: () => Promise<unknown> }) => run(),
    onMutate: ({ relay }) => setPending(relay, true),                  // "pending", never an optimistic relay state (principle 9)
    onSettled: (_d, _e, { relay }) => { setPending(relay, false); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
    onError: fail,
  })
  const resolve = useMutation({ mutationFn: (how: 'adopt' | 'overwrite') => api[how](id), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['config', id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) }, onError: fail })

  if (tanks.isPending) return <p className="text-muted-foreground">Loading…</p>
  if (!t) return <p>Unknown tank. <Link className="underline" to="/">Back</Link></p>
  const c = connectivity(t, nowSec())
  const usable = t.status === 'online' || t.status === 'degraded'
  const plan = (relay: string): RelayPlan => {
    const r = config.data?.intent?.doc.relays.find((x) => x.name === relay)
    return { windows: r?.schedule?.windows ?? null, defaultState: r?.default_state ?? 'off' }
  }
  const now = () => (t.state?.time.trusted ? tankNow(t.state.time.local, Date.now()) : null)
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/" className="text-sm underline">All tanks</Link>
        <h1 className="text-xl">{t.name}</h1>
        <StatusBadge conn={c} />
        {(c.detail || c.reasons.length > 0) && <span className="text-sm text-muted-foreground">{c.detail ?? c.reasons.join(' · ')}</span>}
        {c.stale && <Badge variant="secondary">stale</Badge>}
        {t.config && <Badge variant={t.config.phase === 'rejected' ? 'destructive' : 'secondary'}>config rev {t.config.rev} {t.config.phase}</Badge>}
      </div>
      {t.drift === 'device_ahead' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
          <span>The device has a newer config (rev {config.data?.device_rev}) than the hub. Nothing is overwritten until you choose.</span>
          <Button size="sm" variant="outline" onClick={() => resolve.mutate('adopt')}>Adopt device config</Button>
          <Button size="sm" variant="destructive" onClick={() => confirm('Overwrite the config on the device with the hub version?') && resolve.mutate('overwrite')}>Overwrite device</Button>
        </div>
      )}
      <Readings t={t} />
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Relays">
        {Object.entries(t.state?.relays ?? {}).map(([name, relay]) => (
          <RelayCard key={name} name={name} relay={relay} plan={plan(name)} now={now} disabled={!usable} busy={!!t.pending?.[name]}
            onOverride={(state, ttl) => command.mutate({ relay: name, run: () => api.override(id, name, state, ttl) })}
            onCancel={() => command.mutate({ relay: name, run: () => api.cancel(id, name) })}
            onRearm={() => command.mutate({ relay: name, run: () => api.rearm(id, name) })} />
        ))}
        {!t.state?.config.rev && <p className="text-muted-foreground">No config on this device yet.</p>}
      </section>
      <section>
        <h2 className="mb-2 text-base">Recent events</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {events.data?.events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-3">
              <time className="tabular-nums text-muted-foreground" dateTime={e.t}>{new Date(e.t).toLocaleTimeString()}</time>
              <span>{e.type.replaceAll('_', ' ')}</span>
              <span className="text-muted-foreground">{Object.entries(e.data).map(([k, v]) => `${k} ${String(v)}`).join(', ')}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
