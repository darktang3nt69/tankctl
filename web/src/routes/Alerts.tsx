import { PageHeader } from '@/components/PageHeader'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { AlertTriangle, BellRing, CheckCircle2, Settings2, Bell } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { RULE_DEFAULTS, TempLimits, type Params } from '@/components/alerts'
import { Loading } from '@/components/bits'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { usefulRules } from '@/lib/present'
import { api } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

export function Alerts() {
  const qc = useQueryClient(), [prefs] = usePrefs()
  const active = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 15_000 })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const tanks = useTanks(), tankList = Object.values(tanks.data ?? {})
  const refresh = (key: string) => () => void qc.invalidateQueries({ queryKey: [key] })
  const fail = (e: Error) => toast.error(e.message)
  const ack = useMutation({ mutationFn: api.ack, onSuccess: () => toast.success('Acknowledged'), onSettled: refresh('alerts'), onError: fail })
  const patch = useMutation({ mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patchRule(id, body), onSuccess: () => toast.success('Saved'), onSettled: refresh('rules'), onError: fail })

  const [drafts, setDrafts] = useState<Record<number, { params: Params; bad: boolean }>>({})
  const [version, setVersion] = useState(0)                                // remounts the boxes after a save or a discard
  const reset = () => { setDrafts({}); setVersion((v) => v + 1) }
  const saveAll = useMutation({
    mutationFn: () => Promise.all(Object.entries(drafts).map(([id, d]) => api.patchRule(Number(id), { params: d.params }))),
    onSuccess: async () => { toast.success('Saved'); await qc.invalidateQueries({ queryKey: ['rules'] }); reset() },
    onError: fail,
  })
  const changed = Object.keys(drafts).length, invalid = Object.values(drafts).some((d) => d.bad)

  if (active.isPending || rules.isPending || targets.isPending) return <Loading />
  const error = active.error ?? rules.error ?? targets.error
  if (error && !(active.data && rules.data && targets.data)) return <p role="alert" className="text-destructive">Could not load alerts: {error.message}</p>
  const global = rules.data!.rules.filter((r) => !r.tank_id)
  const shown = usefulRules(global, tankList)
  const custom = tankList.filter((t) => rules.data!.rules.some((r) => r.tank_id === t.id))     // tanks with limits of their own
  const firing = active.data!.active.filter((a) => a.state === 'firing')
  return (
    <div className="flex flex-col gap-6">
      <PageHeader Icon={Bell} title="Alerts" actions={<Button asChild variant="outline"><Link to="/alerts/notifications"><Settings2 aria-hidden />Notifications</Link></Button>}>What is wrong now, and what to watch.</PageHeader>
      {targets.data!.targets.length === 0 && (
        <p className="rounded-2xl bg-warning/15 p-4 text-sm">No notifications are set up, so you will only see alerts on this page. <Link className="font-medium underline" to="/alerts/notifications">Set up notifications</Link></p>
      )}

      <section aria-labelledby="now">
        <h2 id="now" className="mb-3 flex items-center gap-2 text-lg font-semibold"><BellRing className="size-5 text-muted-foreground" aria-hidden />Right now</h2>
        {firing.length === 0 ? <p className="flex items-center gap-2 rounded-2xl border border-dashed p-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-success" aria-hidden />Nothing needs your attention.</p> : (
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
        <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 rounded-2xl bg-card px-4 py-3 ring-1 ring-foreground/10">
              <div className="flex items-center justify-between gap-3">
                <div><p className={cn('text-sm font-medium', !r.enabled && 'text-muted-foreground')}>{r.name}</p><p className="text-xs capitalize text-muted-foreground">{r.severity}</p></div>
                <Switch checked={!!r.enabled} label={r.name} disabled={patch.isPending} onChange={(enabled) => patch.mutate({ id: r.id, body: { enabled } })} />
              </div>
              <TempLimits key={version} type={r.type} params={{ ...RULE_DEFAULTS[r.type], ...r.params }} unit={prefs.unit} onChange={(params, bad) => setDrafts((d) => ({ ...d, [r.id]: { params: params!, bad } }))} />
            </li>
          ))}
        </ul>
      </section>

      {shown.length < global.length && <p className="-mt-6 text-sm text-muted-foreground">Water sensor alerts are hidden: no tank has that sensor fitted.</p>}
      {custom.length > 0 && <p className="-mt-6 text-sm text-muted-foreground">These limits are the default. Own limits for: {custom.map((t, i) => <span key={t.id}>{i > 0 && ', '}<Link className="underline" to={`/tanks/${t.id}/settings`}>{t.name}</Link></span>)}.</p>}

      {changed > 0 && (
        <div className="sticky bottom-14 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3 lg:bottom-0">
          <p className="mr-auto text-sm text-muted-foreground">{changed} {changed === 1 ? 'rule' : 'rules'} changed</p>
          <Button variant="ghost" size="lg" onClick={reset}>Discard</Button>
          <Button size="lg" loading={saveAll.isPending} disabled={invalid} onClick={() => saveAll.mutate()}>Save limits</Button>
        </div>
      )}
    </div>
  )
}
