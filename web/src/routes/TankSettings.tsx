import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { limitSummary, RULE_DEFAULTS, TempLimits } from '@/components/alerts'
import { Loading } from '@/components/bits'
import { PageHeader } from '@/components/PageHeader'
import { SELECT } from '@/components/settings'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { api, type Rule, type TankSettingsView } from '@/lib/api'
import { useTanks } from '@/lib/live-provider'
import { usefulRules } from '@/lib/present'
import { usePrefs } from '@/lib/prefs'
import { connectivity } from '@/lib/status'
import { REMIND, RETENTION, remindLabel, retentionLabel } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { Schedule } from './Schedule'

const SECTIONS = [
  ['alerts', 'Alerts', "Alerts and notifications for this tank. Anything set here applies to this tank only; the rest follows the global setting."],
  ['schedule', 'Schedule', "When this tank's devices switch on and off. Saved to the tank itself."],
  ['care', 'Care', 'What is switched off while feeding or cleaning, how long, and automatic feeding times. Saved on the hub.'],
  ['pins', 'Pins', 'Which pin each device is wired to. Saved to the tank itself.'],
] as const

const PAUSES = [[1, '1 hour'], [8, '8 hours'], [24, '1 day'], [72, '3 days'], [168, '7 days']] as const

/** One line of a list: title (and a summary), this tank's own mark with a way back to global, and an optional control on the right. */
function Row({ title, summary, custom, onReset, busy, aside, card, children }: { title: string; card?: boolean; summary?: string; custom: boolean; onReset: () => void; busy: boolean; aside?: ReactNode; children?: ReactNode }) {
  return (
    <li className={cn('flex flex-col gap-1 px-4 py-3', card && 'rounded-2xl bg-card ring-1 ring-foreground/10')}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {custom && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">Custom</span>}
          </div>
          {summary && <p className="text-sm text-muted-foreground">{summary}</p>}
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {custom && <Button variant="outline" size="sm" disabled={busy} aria-label={`Use the global setting for ${title}`} onClick={onReset}>Use global</Button>}
          {aside}
        </span>
      </div>
      {children}
    </li>
  )
}
const LIST = 'divide-y overflow-hidden rounded-2xl bg-card ring-1 ring-foreground/10'

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

/** The tank's page of settings: its own alert and notification overrides, and the board's schedule and pins. */
export function TankSettings() {
  const { id = '', section } = useParams()
  const tanks = useTanks()
  const view = useQuery({ queryKey: ['tank-settings', id], queryFn: () => api.tankSettings(id) })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.config(id) })
  const care = useQuery({ queryKey: ['care', id], queryFn: () => api.care(id) })
  const [, , about] = SECTIONS.find(([key]) => key === section) ?? SECTIONS[0]
  const current = SECTIONS.find(([key]) => key === section)?.[0] ?? 'alerts'
  const t = tanks.data?.[id], doc = config.data?.intent?.doc
  const changed = view.data && rules.data ? Object.keys(view.data.overrides).length + rules.data.rules.filter((r) => r.tank_id === id).length : null
  const summary: Record<string, string | undefined> = {
    alerts: changed == null ? undefined : changed ? `${changed} changed` : 'Nothing changed',
    schedule: doc?.relays.map((r) => { const w = r.schedule?.windows?.[0]; return w ? `${cap(r.name)} ${w.on}–${w.off}` : `${cap(r.name)} always ${r.default_state}` }).join(', '),
    care: care.data && `${care.data.feed.times?.length ? `Feeds at ${care.data.feed.times.join(', ')}` : 'No automatic feeding'}${care.data.maintenance.schedule ? ' · Maintenance reminders' : ''}`,
    pins: doc && `GPIO ${[...doc.relays.map((r) => r.gpio), ...(doc.sensors ?? []).map((x) => x.gpio), ...(doc.feeder ? [doc.feeder.gpio] : [])].join(', ')}`,
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader Icon={Settings2} title={`${t?.name ?? id}'s settings`} actions={t && <StatusBadge conn={connectivity(t, Date.now() / 1000)} />}>{about}</PageHeader>
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-10">
        <nav aria-label="Sections" className="-mx-4 flex gap-1 overflow-x-auto px-4 lg:sticky lg:top-4 lg:mx-0 lg:flex-col lg:px-0">
          {SECTIONS.map(([key, name]) => (
            <Link key={key} to={`/tanks/${id}/settings/${key}`} aria-current={key === current ? 'page' : undefined}
              className={cn('flex min-h-11 shrink-0 flex-col justify-center rounded-lg px-3 py-1.5 text-sm font-medium', key === current ? 'bg-primary/12 text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
              {name}<span className="hidden text-xs font-normal text-muted-foreground lg:block">{summary[key]}</span>
            </Link>
          ))}
        </nav>
        <div>{current === 'alerts' ? <Overrides id={id} /> : <Schedule part={current} />}</div>
      </div>
    </div>
  )
}

function Overrides({ id }: { id: string }) {
  const qc = useQueryClient(), [prefs] = usePrefs(), [editing, setEditing] = useState<string | null>(null)
  const view = useQuery({ queryKey: ['tank-settings', id], queryFn: () => api.tankSettings(id) })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const tanks = useTanks()
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['tank-settings', id] }); void qc.invalidateQueries({ queryKey: ['rules'] }) }
  const fail = (e: Error) => toast.error(e.message)
  const save = useMutation({ mutationFn: (b: Record<string, unknown>) => api.saveTankSettings(id, b), onSuccess: () => toast.success('Saved'), onSettled: refresh, onError: fail })
  const ruleCall = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: () => toast.success('Saved'), onSettled: refresh, onError: fail })

  if (view.isPending || rules.isPending || targets.isPending) return <Loading />
  if (view.error || rules.error || targets.error) return <p role="alert" className="text-destructive">Could not load this tank's settings: {(view.error ?? rules.error ?? targets.error)!.message}</p>
  const v = view.data as TankSettingsView
  const mine = (type: string) => rules.data!.rules.find((r) => r.tank_id === id && r.type === type)
  const globals = usefulRules(rules.data!.rules.filter((r) => r.tank_id === null), Object.values(tanks.data ?? {}))
  const busy = save.isPending || ruleCall.isPending
  const own = (k: keyof TankSettingsView['overrides']) => k in v.overrides
  const reset = (k: string) => () => save.mutate({ [k]: null })
  const paused = v.snooze_until * 1000 > Date.now()
  const copy = (g: Rule, change: Record<string, unknown>) => api.addRule({ name: g.name, type: g.type, tank_id: id, severity: g.severity, params: g.params, ...change })
  const until = new Date(v.snooze_until * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: prefs.clock === '12h' ? 'h12' : 'h23' })

  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-start gap-6 xl:grid-cols-2">
      <section aria-labelledby="ts-alerts" className="flex flex-col gap-3">
        <h2 id="ts-alerts" className="text-lg font-semibold">Alert limits</h2>
        <ul className={LIST}>
          {globals.map((g) => {
            const o = mine(g.type), r = o ?? g, params = { ...RULE_DEFAULTS[g.type], ...r.params }, open = editing === g.type
            return (
              <Row key={g.id} title={g.name} summary={limitSummary(g.type, params, prefs.unit)} custom={!!o} busy={busy} onReset={() => ruleCall.mutate(() => api.delRule(o!.id))}
                aside={<>
                  <Button variant={open ? 'secondary' : 'ghost'} size="sm" aria-expanded={open} aria-label={`Edit limits for ${g.name}`} onClick={() => setEditing(open ? null : g.type)}>Edit</Button>
                  <Switch checked={r.enabled} label={g.name} disabled={busy} onChange={(enabled) => ruleCall.mutate(() => (o ? api.patchRule(o.id, { enabled }) : copy(g, { enabled })))} />
                </>}>
                {open && (
                  <div className="pt-2">
                    <TempLimits key={JSON.stringify([r.id, r.params])} type={g.type} params={params} unit={prefs.unit} busy={busy}
                      onSave={(p, done) => ruleCall.mutate(() => (o ? api.patchRule(o.id, { params: p }) : copy(g, { params: { ...g.params, ...p } })), { onSuccess: done })} />
                  </div>
                )}
              </Row>
            )
          })}
        </ul>
      </section>

      <section aria-labelledby="ts-how" className="flex flex-col gap-3">
        <h2 id="ts-how" className="text-lg font-semibold">When and where</h2>
        <ul className={LIST}>
          <Quiet key={JSON.stringify(v.effective.quiet)} q={v.effective.quiet} busy={busy} custom={own('quiet')} onReset={reset('quiet')} onSave={(quiet) => save.mutate({ quiet })} />
          <Row title="Remind again" summary="While an alert stays open." custom={own('remind_after_min')} busy={busy} onReset={reset('remind_after_min')}
            aside={<select aria-label="Remind again" className={cn(SELECT, 'w-44 text-foreground')} value={v.effective.remind_after_min} disabled={busy} onChange={(e) => save.mutate({ remind_after_min: Number(e.target.value) })}>{REMIND.map((m) => <option key={m} value={m}>{remindLabel(m)}</option>)}</select>} />
          <Where key={JSON.stringify(v.effective.notify_targets)} chosen={v.effective.notify_targets} targets={targets.data!.targets} busy={busy} custom={own('notify_targets')} onReset={reset('notify_targets')} onSave={(notify_targets) => save.mutate({ notify_targets })} />
          <Row title="Pause alerts" custom={false} busy={busy} onReset={() => {}}
            summary={paused ? `Paused until ${until}. Alerts still show in the app.` : 'Holds notifications, critical ones too. Alerts still show in the app.'}
            aside={paused
              ? <Button variant="outline" size="sm" disabled={busy} onClick={() => save.mutate({ snooze_hours: 0 })}>Cancel the pause</Button>
              : <div className="flex flex-wrap gap-1">{PAUSES.map(([h, label]) => <Button key={h} variant="outline" size="sm" disabled={busy} onClick={() => save.mutate({ snooze_hours: h })}>{label}</Button>)}</div>} />
          <Row title="Keep readings" summary={v.effective.retention_days > 0 ? 'Older readings are deleted overnight; events stay.' : undefined} custom={own('retention_days')} busy={busy} onReset={reset('retention_days')}
            aside={<select aria-label="Keep readings" className={cn(SELECT, 'w-44 text-foreground')} value={v.effective.retention_days} disabled={busy} onChange={(e) => save.mutate({ retention_days: Number(e.target.value) })}>{RETENTION.map((d) => <option key={d} value={d}>{retentionLabel(d)}</option>)}</select>} />
        </ul>
      </section>
      </div>
      <p className="text-sm text-muted-foreground">The tank's own safety limits are not set here. They live on the board and always apply.</p>
    </div>
  )
}

type Common = { busy: boolean; custom: boolean; onReset: () => void }

function Quiet({ q, busy, custom, onReset, onSave }: Common & { q: TankSettingsView['effective']['quiet']; onSave: (q: TankSettingsView['effective']['quiet']) => void }) {
  const [d, setD] = useState(q), bad = d.enabled && d.start === d.end, dirty = JSON.stringify(d) !== JSON.stringify(q)
  return (
    <Row title="Quiet hours" summary={d.enabled ? 'Only critical alerts are sent between these times.' : 'Off: alerts are sent at any time.'} custom={custom} busy={busy} onReset={onReset}
      aside={<Switch checked={d.enabled} label="Quiet hours" disabled={busy} onChange={(enabled) => setD({ ...d, enabled })} />}>
      {(d.enabled || dirty) && (
        <form className="flex flex-wrap items-center gap-3 pt-1" onSubmit={(e) => { e.preventDefault(); if (!bad) onSave(d) }}>
          {d.enabled && (['start', 'end'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm text-muted-foreground">{k === 'start' ? 'From' : 'Until'}
              <Input type="time" value={d[k]} required onChange={(e) => setD({ ...d, [k]: e.target.value })} className="h-9 w-32 font-mono text-foreground" />
            </label>
          ))}
          {dirty && <Button type="submit" disabled={busy || bad}>Save</Button>}
          {bad && <p role="alert" className="basis-full text-sm text-destructive">Start and end cannot be the same time.</p>}
        </form>
      )}
    </Row>
  )
}

function Where({ chosen, targets, busy, custom, onReset, onSave }: Common & { chosen: number[] | null; targets: { id: number; name: string }[]; onSave: (t: number[] | null) => void }) {
  const [only, setOnly] = useState(chosen !== null), [ids, setIds] = useState<number[]>(chosen ?? [])
  const none = targets.length === 0
  const dirty = only ? JSON.stringify([...ids].sort()) !== JSON.stringify([...(chosen ?? [])].sort()) || chosen === null : chosen !== null
  return (
    <Row title="Send alerts to" summary={none ? 'No destinations are set up yet.' : undefined} custom={custom} busy={busy} onReset={onReset}
      aside={none
        ? <Link className="text-sm font-medium text-primary hover:underline" to="/alerts/notifications">Set up notifications</Link>
        : <fieldset className="flex gap-4 text-sm">
            <legend className="sr-only">Where this tank's alerts go</legend>
            {[false, true].map((o) => <label key={String(o)} className="flex min-h-9 cursor-pointer items-center gap-2"><input type="radio" name="where" className="size-4 accent-primary" checked={only === o} onChange={() => setOnly(o)} />{o ? 'Only these' : 'All destinations'}</label>)}
          </fieldset>}>
      {!none && (only || dirty) && (
        <form className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1" onSubmit={(e) => { e.preventDefault(); onSave(only ? ids : null) }}>
          {only && targets.map((t) => (
            <label key={t.id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={ids.includes(t.id)} onChange={(e) => setIds(e.target.checked ? [...ids, t.id] : ids.filter((i) => i !== t.id))} />{t.name}
            </label>
          ))}
          {dirty && <Button type="submit" disabled={busy}>Save</Button>}
          {only && ids.length === 0 && <p role="alert" className="basis-full text-sm text-warning">Nothing is chosen, so no one will be told about this tank's alerts. They still show in the app.</p>}
        </form>
      )}
    </Row>
  )
}
