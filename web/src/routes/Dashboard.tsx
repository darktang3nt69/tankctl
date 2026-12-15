import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bell, Fish, Plus, Power, Wifi } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Loading, readings, Stat } from '@/components/bits'
import { RELAY_ICON } from '@/components/icons'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { relayKind, summarize } from '@/lib/present'
import { connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

// three tiles side by side on a phone, icon above text; the usual row layout from sm up
const compact = 'flex-col items-start gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4'
const FIELDS = [['id', 'Device id', 'tank1'], ['name', 'Name', 'Living room'], ['address', 'Address', 'http://192.168.1.50'], ['token', 'Device token', '']] as const

function AddTank({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const add = useMutation({ mutationFn: api.addTank, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['tanks'] }); onClose() }, onError: (e) => toast.error(e.message) })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    add.mutate(Object.fromEntries(new FormData(e.currentTarget)) as { id: string; name: string; address: string; token: string })
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a tank</DialogTitle><DialogDescription>Point the hub at a device on your network.</DialogDescription></DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={submit}>
          {FIELDS.map(([k, label, ph]) => (
            <div key={k} className="flex flex-col gap-1.5">
              <Label htmlFor={`add-${k}`}>{label}</Label>
              <Input id={`add-${k}`} name={k} placeholder={ph} required autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className="h-11" type={k === 'token' ? 'password' : 'text'} />
            </div>
          ))}
          <Button type="submit" size="lg" disabled={add.isPending}>{add.isPending ? 'Adding…' : 'Add tank'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TankCard({ t }: { t: TankView }) {
  const c = connectivity(t, Date.now() / 1000)
  return (
    <Link to={`/tanks/${t.id}`} className="block h-full rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
      <Card className={cn('h-full py-0 transition-shadow duration-200 hover:ring-foreground/30', !!t.alerts?.length && 'ring-destructive/70')}>
        <CardContent className="flex h-full flex-col gap-4 p-4">
          <div className="flex items-start justify-between gap-2"><h2 className="text-lg font-semibold">{t.name}</h2><StatusBadge conn={c} /></div>
          <dl className={cn('grid grid-cols-2 gap-3', c.stale && 'opacity-60')}>
            {readings(t.state?.sensors).map((r) => (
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
                <li key={n} className={cn('flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm capitalize', r.latched ? 'bg-destructive/10 text-destructive' : r.on ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>
                  <Icon className="size-4" aria-hidden />{n.replaceAll('_', ' ')} {r.latched ? 'cut off' : r.on ? 'on' : 'off'}{r.override ? ' · override' : ''}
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
  if (isPending) return <Loading />
  if (error) return (
    <div role="alert" className="flex flex-col items-start gap-3"><p className="text-destructive">Could not load tanks: {error.message}</p><Button variant="outline" onClick={() => void refetch()}>Try again</Button></div>
  )
  const tanks = Object.values(data)
  const s = summarize(tanks)
  const alerts = tanks.flatMap((t) => (t.alerts ?? []).map((a) => ({ t, a })))
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-mono text-2xl font-semibold">Overview</h1>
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
          {alerts.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="Active alerts" aria-live="polite">
              {alerts.map(({ t, a }) => (
                <li key={`${t.id}/${a.rule.id}/${a.subject}`}>
                  <Link to={`/tanks/${t.id}`} className="flex min-h-11 items-center gap-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden /><span><strong>{t.name}:</strong> {a.message}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Stat className={compact} icon={<Wifi className="size-5" aria-hidden />} label="Tanks online" value={`${s.online}/${s.total}`} />
            <Stat className={compact} icon={<Power className="size-5" aria-hidden />} label="Relays on" value={String(s.relaysOn)} />
            <Link to="/alerts" className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60"><Stat className={cn(compact, 'h-full hover:ring-foreground/30')} icon={<Bell className="size-5" aria-hidden />} label="Active alerts" value={String(s.alerts)} tone={s.alerts ? 'critical' : undefined} /></Link>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{tanks.map((t) => <li key={t.id}><TankCard t={t} /></li>)}</ul>
        </>
      )}
      <AddTank open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
