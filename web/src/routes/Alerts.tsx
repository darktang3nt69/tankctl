import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BellRing, CheckCircle2, Send, Smartphone, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { AddDiscord, AddPhone, TempLimits } from '@/components/alerts'
import { BackLink, Loading } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Target } from '@/lib/api'
import { cn } from '@/lib/utils'

export function Alerts() {
  const qc = useQueryClient()
  const active = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 15_000 })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const [removing, setRemoving] = useState<Target | null>(null)
  const refresh = (key: string) => () => void qc.invalidateQueries({ queryKey: [key] })
  const fail = (e: Error) => toast.error(e.message)
  const ack = useMutation({ mutationFn: api.ack, onSuccess: () => toast.success('Acknowledged'), onSettled: refresh('alerts'), onError: fail })
  const patch = useMutation({ mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patchRule(id, body), onSuccess: () => toast.success('Saved'), onSettled: refresh('rules'), onError: fail })
  const add = useMutation({ mutationFn: api.addTarget, onSuccess: () => toast.success('Added. Send a test to check it.'), onSettled: refresh('targets'), onError: fail })
  const test = useMutation({ mutationFn: api.testTarget, onSuccess: (r) => (r.delivered ? toast.success('Test sent. Check your phone.') : toast.error('The test could not be delivered.')), onError: fail })
  const remove = useMutation({ mutationFn: api.delTarget, onSuccess: () => setRemoving(null), onSettled: refresh('targets'), onError: fail })

  if (active.isPending || rules.isPending || targets.isPending) return <Loading />
  const error = active.error ?? rules.error ?? targets.error
  if (error) return <p role="alert" className="text-destructive">Could not load alerts: {error.message}</p>
  const firing = active.data!.active.filter((a) => a.state === 'firing')
  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <div><BackLink to="/">All tanks</BackLink><h1 className="font-mono text-2xl font-semibold">Alerts</h1></div>

      <section aria-labelledby="now">
        <h2 id="now" className="mb-3 flex items-center gap-2 text-lg font-semibold"><BellRing className="size-5 text-muted-foreground" aria-hidden />Right now</h2>
        {firing.length === 0 ? <p className="flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-primary" aria-hidden />Nothing needs your attention.</p> : (
          <ul className="flex flex-col gap-2" aria-live="polite">
            {firing.map((a) => (
              <li key={`${a.rule_id}/${a.tank_id}/${a.subject}`} className="flex flex-wrap items-center gap-3 rounded-lg bg-destructive/10 p-3 text-sm">
                <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />
                <Link to={`/tanks/${a.tank_id}`} className="min-w-0 flex-1 text-destructive"><strong>{a.rule}</strong>: {a.detail}</Link>
                {a.acked ? <span className="text-muted-foreground">Acknowledged</span> : <Button variant="outline" disabled={ack.isPending} onClick={() => ack.mutate(a)}>Acknowledge</Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="phones">
        <h2 id="phones" className="mb-3 flex items-center gap-2 text-lg font-semibold"><Smartphone className="size-5 text-muted-foreground" aria-hidden />Where to send them</h2>
        <Card className="py-0">
          <CardContent className="flex flex-col gap-4 p-4">
            {targets.data!.targets.length > 0 && (
              <ul className="flex flex-col divide-y">
                {targets.data!.targets.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 py-2">
                    <div className="min-w-0 flex-1"><p className="text-sm font-medium">{t.name}</p><p className="truncate font-mono text-xs text-muted-foreground">{t.kind === 'discord' ? 'Discord channel' : (t.config.topic ?? 'Webhook')}</p></div>
                    <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate(t.id)}><Send aria-hidden />Test</Button>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${t.name}`} onClick={() => setRemoving(t)}><Trash2 className="size-5" aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
            {([['Add a phone (ntfy)', <AddPhone key="p" busy={add.isPending} onAdd={(t) => add.mutate(t)} />], ['Add Discord', <AddDiscord key="d" busy={add.isPending} onAdd={(t) => add.mutate(t)} />]] as const).map(([label, form], i) => (
              <details key={label} open={targets.data!.targets.length === 0 && i === 0}>
                <summary className="flex min-h-11 items-center text-sm font-medium">{label}</summary>{form}
              </details>
            ))}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="rules">
        <h2 id="rules" className="mb-3 flex items-center gap-2 text-lg font-semibold"><AlertTriangle className="size-5 text-muted-foreground" aria-hidden />What to watch</h2>
        <ul className="divide-y rounded-xl bg-card ring-1 ring-foreground/10">
          {rules.data!.rules.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div><p className={cn('text-sm font-medium', !r.enabled && 'text-muted-foreground')}>{r.name}</p><p className="text-xs capitalize text-muted-foreground">{r.severity}</p></div>
                <Button variant={r.enabled ? 'secondary' : 'outline'} size="lg" role="switch" aria-checked={r.enabled} aria-label={r.name} disabled={patch.isPending} onClick={() => patch.mutate({ id: r.id, body: { enabled: !r.enabled } })}>{r.enabled ? 'On' : 'Off'}</Button>
              </div>
              {r.type === 'temp_range' && <TempLimits params={{ min_c: 20, max_c: 30, ...r.params }} onSave={(params) => patch.mutate({ id: r.id, body: { params } })} />}
            </li>
          ))}
        </ul>
      </section>

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove {removing?.name}?</DialogTitle><DialogDescription>Alerts will no longer be sent there.</DialogDescription></DialogHeader>
          <Button size="lg" variant="destructive" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>Yes, remove</Button>
        </DialogContent>
      </Dialog>
    </div>
  )
}
