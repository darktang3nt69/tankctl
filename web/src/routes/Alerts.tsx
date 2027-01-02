import { PageHeader } from '@/components/PageHeader'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { AlertTriangle, BellRing, CheckCircle2, Settings2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { EVERY, ruleNotice, say } from '@/components/notice'
import { Loading } from '@/components/bits'
import { Folding } from '@/components/motion'
import { Near } from '@/components/Near'
import { LIST, RuleRow } from '@/components/Row'
import type { Params } from '@/components/alerts'
import { Button } from '@/components/ui/button'
import { ruleName, usefulRules } from '@/lib/present'
import { api, type Rule } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { usePrefs } from '@/lib/prefs'

export function Alerts() {
  const qc = useQueryClient(), [prefs] = usePrefs()
  const active = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 15_000 })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const tanks = useTanks(), tankList = Object.values(tanks.data ?? {})
  const refresh = (key: string) => () => void qc.invalidateQueries({ queryKey: [key] })
  const fail = (e: Error) => toast.error(e.message)
  const ack = useMutation({ mutationFn: api.ack, onSuccess: (_d, a) => say(['Alert acknowledged', `${tanks.data?.[a.tank_id]?.name ?? a.tank_id}: ${ruleName(a.rule)}. No more reminders for it.`]), onSettled: refresh('alerts'), onError: fail })
  const patch = useMutation({ mutationFn: ({ rule, body }: { rule: Rule; body: { enabled?: boolean; params?: Params } }) => api.patchRule(rule.id, body),
    onSuccess: (_d, { rule, body }) => say(ruleNotice({ ...rule, params: { ...rule.params, ...body.params } }, body.params ? 'limits' : body.enabled ? 'on' : 'off', EVERY, prefs.unit)), onSettled: refresh('rules'), onError: fail })

  const [editing, setEditing] = useState<number | null>(null)

  if (active.isPending || rules.isPending || targets.isPending) return <Loading as="alerts" />
  const error = active.error ?? rules.error ?? targets.error
  if (error && !(active.data && rules.data && targets.data)) return <p role="alert" className="text-destructive">Could not load alerts: {error.message}</p>
  const global = rules.data!.rules.filter((r) => !r.tank_id)
  const shown = usefulRules(global, tankList)
  const custom = tankList.filter((t) => rules.data!.rules.some((r) => r.tank_id === t.id))     // tanks with limits of their own
  const firing = active.data!.active.filter((a) => a.state === 'firing')
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Alerts" actions={<Button asChild variant="outline"><Link to="/alerts/notifications"><Settings2 aria-hidden />Notifications</Link></Button>}>What is wrong now, and what to watch.</PageHeader>
      {targets.data!.targets.length === 0 && (
        <p className="rounded-2xl bg-warning/15 p-4 text-sm">No notifications are set up, so you will only see alerts on this page. <Link className="-my-3 inline-block py-3 font-medium underline" to="/alerts/notifications">Set up notifications</Link></p>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-2">
      <section aria-labelledby="now">
        <h2 id="now" className="mb-3 flex items-center gap-2 text-lg font-semibold"><BellRing className="size-5 text-muted-foreground" aria-hidden />Right now</h2>
        {firing.length === 0 ? <p className="flex items-center gap-2 rounded-2xl border border-dashed p-4 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-success" aria-hidden />Nothing needs your attention.</p> : (
          <div className="max-h-[65dvh] overflow-y-auto rounded-lg">{/* scrolls by itself: a long list must not push the rest of the page away */}
          <ul className="flex flex-col gap-2" aria-live={firing.length > 20 ? 'off' : 'polite'}>
            <AnimatePresence initial={false}>{firing.map((a, i) => (
              <Folding as="li" gap={8} key={`${a.rule_id}/${a.tank_id}/${a.subject}`}><Near as="div" keep first={i < 20} height={64} className="flex flex-wrap items-center gap-3 rounded-lg bg-destructive/10 p-3 text-sm" stand={`${tanks.data?.[a.tank_id]?.name ?? a.tank_id}: ${ruleName(a.rule)}`}>{() => <>
                <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />
                <Link to={`/tanks/${a.tank_id}`} className="min-w-0 flex-1 text-destructive"><strong>{tanks.data?.[a.tank_id]?.name ?? a.tank_id}: {ruleName(a.rule)}</strong>, {a.detail}</Link>
                {a.acked ? <span className="text-muted-foreground">Acknowledged</span> : <Button variant="outline" disabled={ack.isPending} onClick={() => ack.mutate(a)}>Acknowledge</Button>}
              </>}</Near></Folding>
            ))}</AnimatePresence>
          </ul>
          </div>
        )}
      </section>

      <section aria-labelledby="rules">
        <h2 id="rules" className="mb-3 flex items-center gap-2 text-lg font-semibold"><AlertTriangle className="size-5 text-muted-foreground" aria-hidden />What to watch</h2>
        <ul className={LIST}>
          {shown.map((r) => (
            <RuleRow key={r.id} rule={r} unit={prefs.unit} busy={patch.isPending} note={r.severity.charAt(0).toUpperCase() + r.severity.slice(1)} open={editing === r.id} onOpen={(open) => setEditing(open ? r.id : null)}
              onToggle={(enabled) => patch.mutate({ rule: r, body: { enabled } })} onSave={(params, done) => patch.mutate({ rule: r, body: { params } }, { onSuccess: done })} />
          ))}
        </ul>
        {shown.length < global.length && <p className="mt-3 text-sm text-muted-foreground">Water sensor alerts are hidden: no tank has that sensor fitted.</p>}
        {custom.length > 0 && <p className="mt-3 text-sm text-muted-foreground">These limits are the default. Own limits for: {custom.map((t, i) => <span key={t.id}>{i > 0 && ', '}<Link className="underline" to={`/tanks/${t.id}/settings`}>{t.name}</Link></span>)}.</p>}
      </section>
      </div>
    </div>
  )
}
