import { PageHeader } from '@/components/Water'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BellRing, CheckCircle2, Settings2, Bell } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { TempLimits } from '@/components/alerts'
import { Loading } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

// mirrors DEFAULT_PARAMS in hub/app/alerts/rules.py, so a box shows what is in force
const RULE_DEFAULTS: Record<string, Record<string, number>> = {
  device_offline: { for_s: 60 }, connection_fault: { for_s: 0 }, temp_range: { min_c: 20, max_c: 30, for_s: 30 }, tds_range: { for_s: 60 }, sensor_invalid: { for_s: 120 },
  cutoff_tripped: { for_s: 0 }, time_untrusted: { for_s: 300 }, config_invalid: { for_s: 0 }, wifi_weak: { rssi: -80, for_s: 300 },
}

export function Alerts() {
  const qc = useQueryClient(), [prefs] = usePrefs()
  const active = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 15_000 })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const refresh = (key: string) => () => void qc.invalidateQueries({ queryKey: [key] })
  const fail = (e: Error) => toast.error(e.message)
  const ack = useMutation({ mutationFn: api.ack, onSuccess: () => toast.success('Acknowledged'), onSettled: refresh('alerts'), onError: fail })
  const patch = useMutation({ mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patchRule(id, body), onSuccess: () => toast.success('Saved'), onSettled: refresh('rules'), onError: fail })

  if (active.isPending || rules.isPending || targets.isPending) return <Loading />
  const error = active.error ?? rules.error ?? targets.error
  if (error && !(active.data && rules.data && targets.data)) return <p role="alert" className="text-destructive">Could not load alerts: {error.message}</p>
  const firing = active.data!.active.filter((a) => a.state === 'firing')
  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <PageHeader Icon={Bell} title="Alerts" actions={<Button asChild variant="outline"><Link to="/alerts/notifications"><Settings2 aria-hidden />Notifications</Link></Button>}>What is wrong now, and what to watch.</PageHeader>
      {targets.data!.targets.length === 0 && (
        <p className="rounded-xl bg-warning/15 p-4 text-sm">No notifications are set up, so you will only see alerts on this page. <Link className="font-medium underline" to="/alerts/notifications">Set up notifications</Link></p>
      )}

      <section aria-labelledby="now">
        <h2 id="now" className="mb-3 flex items-center gap-2 text-lg font-semibold"><BellRing className="size-5 text-muted-foreground" aria-hidden />Right now</h2>
        {firing.length === 0 ? <p className="flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-success" aria-hidden />Nothing needs your attention.</p> : (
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

      <section aria-labelledby="rules">
        <h2 id="rules" className="mb-3 flex items-center gap-2 text-lg font-semibold"><AlertTriangle className="size-5 text-muted-foreground" aria-hidden />What to watch</h2>
        <ul className="divide-y rounded-xl bg-card ring-1 ring-foreground/10">
          {rules.data!.rules.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div><p className={cn('text-sm font-medium', !r.enabled && 'text-muted-foreground')}>{r.name}</p><p className="text-xs capitalize text-muted-foreground">{r.severity}</p></div>
                <Button variant={r.enabled ? 'secondary' : 'outline'} size="lg" role="switch" aria-checked={r.enabled} aria-label={r.name} disabled={patch.isPending} onClick={() => patch.mutate({ id: r.id, body: { enabled: !r.enabled } })}>{r.enabled ? 'On' : 'Off'}</Button>
              </div>
              <TempLimits type={r.type} params={{ ...RULE_DEFAULTS[r.type], ...r.params }} unit={prefs.unit} busy={patch.isPending} onSave={(params, done) => patch.mutate({ id: r.id, body: { params } }, { onSuccess: done })} />
            </li>
          ))}
        </ul>
      </section>

    </div>
  )
}
