/** The whole tank at a glance: readings, equipment, today's schedule, what the alerts say. Only what this tank reports. */
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Bell, CalendarClock, CheckCircle2, CircleSlash, Clock, Waves, Wifi } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { readings, Trend } from '@/components/bits'
import { Equipment } from '@/components/Equipment'
import { RELAY_ICON } from '@/components/icons'
import { Panel } from '@/components/Panel'
import { StatusBadge } from '@/components/StatusBadge'
import { Water } from '@/components/Water'
import { api } from '@/lib/api'
import { daySegments } from '@/lib/edit'
import { photoUrl } from '@/lib/photo'
import { toUnit, unitLabel, usePrefs } from '@/lib/prefs'
import { nextChangeText, relayKind, trend } from '@/lib/present'
import { tankNow } from '@/lib/schedule'
import { ago, connectivity, type TankView } from '@/lib/status'
import { cn } from '@/lib/utils'

const cap = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')

function Metric({ Icon, label, value, unit, note, tone, className, children }: { className?: string; Icon: typeof Bell; label: string; value: string; unit?: string; note?: string; tone?: string; children?: React.ReactNode }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1 rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/6', className)}>
      <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="size-4 shrink-0 text-chart" aria-hidden />{label}</dt>
      <dd className="font-mono text-3xl font-semibold">{value}{unit && <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>}</dd>
      {note && <dd className={cn('text-xs', tone ?? 'text-muted-foreground')}>{note}</dd>}
      {children && <dd className="mt-auto">{children}</dd>}
    </div>
  )
}

export function Overview({ t }: { t: TankView }) {
  const [prefs] = usePrefs()
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const config = useQuery({ queryKey: ['config', t.id], queryFn: () => api.config(t.id) })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules })
  const history = useQuery({ queryKey: ['history', t.id], queryFn: () => api.history(t.id, Math.floor(Date.now() / 1000) - 86400), refetchInterval: 60_000 })
  const c = connectivity(t, now)
  const relays = Object.entries(t.state?.relays ?? {})
  const clock = t.state?.time.trusted ? tankNow(t.state.time.local, now * 1000) : null
  const sensors = readings(t.state?.sensors, prefs.unit)          // already only the fitted ones
  const windows = (name: string) => config.data?.intent?.doc.relays.find((x) => x.name === name)?.schedule?.windows ?? null
  const scheduled = relays.filter(([n]) => windows(n)?.length)
  const firing = new Map((t.alerts ?? []).map((a) => [a.rule.id, a.message]))
  return (
    <div className="enter-list grid items-start gap-4 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_17rem]">
      <dl aria-label="Readings and status" className="grid grid-cols-2 gap-4 lg:col-span-2 xl:col-span-3 xl:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
        {sensors.map((s) => {
          const temp = s.key === 'temp'
          return (
            <Metric key={s.key} Icon={s.Icon} label={s.short} value={s.value} unit={s.unit} note={c.stale ? 'Last known reading' : undefined} tone="text-warning">
              <Trend className="w-full! items-start!" data={trend(history.data?.samples ?? [], temp ? 'water_temp' : 'tds', temp ? (v) => toUnit(v, prefs.unit) : undefined)} unit={temp ? unitLabel(prefs.unit) : 'ppm'} />
            </Metric>
          )
        })}
        {relays.map(([name, r]) => (
          <Metric key={name} className="max-sm:hidden" Icon={RELAY_ICON[relayKind(name)]} label={cap(name)} value={r.latched ? 'Cut off' : r.on ? 'On' : 'Off'} note={r.override ? 'Switched by hand' : (clock && nextChangeText(windows(name), clock.sod, clock.dow, prefs.clock)) || 'No schedule'} />
        ))}
        <Metric Icon={Wifi} label="Connection" value={c.label} note={t.state?.net?.rssi != null && !c.stale ? `Wi-Fi ${t.state.net.rssi} dBm` : c.detail} />
        <Metric className="max-sm:col-span-2" Icon={Clock} label="Last update" value={t.last_seen == null ? 'Never' : ago(now - t.last_seen)} note={c.stale ? 'Readings may be out of date' : 'Live'} tone={c.stale ? 'text-warning' : 'text-success'} />
      </dl>

      <Equipment t={t} />

      <Panel Icon={CalendarClock} title="Today's schedule" action={<Link to={`/tanks/${t.id}/schedule`} className="rounded text-xs font-medium text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/60">Edit</Link>}>
        {scheduled.length === 0 && <p className="text-sm text-muted-foreground">Nothing is on a schedule. Switches stay as you leave them until their hour is up.</p>}
        <ul className="flex flex-col gap-4">
          {clock && scheduled.map(([name]) => {
            const segs = daySegments(windows(name)!, clock.dow)
            const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
            return (
              <li key={name} className="flex flex-col gap-1.5">
                <p className="flex justify-between gap-2 text-sm"><span className="font-medium">{cap(name)}</span><span className="text-muted-foreground">{nextChangeText(windows(name), clock.sod, clock.dow, prefs.clock)}</span></p>
                <div role="img" aria-label={segs.length ? `${cap(name)} on ${segs.map(([a, b]) => `${hm(a)} to ${hm(b)}`).join(', ')}` : `${cap(name)} off all day`} className="relative h-3 rounded-full bg-muted">
                  {segs.map(([a, b]) => <span key={a} className="absolute inset-y-0 rounded-full bg-primary/80" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}
                  <span aria-hidden className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${clock.sod / 864}%` }} />
                </div>
              </li>
            )
          })}
        </ul>
        {scheduled.length > 0 && <div aria-hidden className="flex justify-between font-mono text-xs text-muted-foreground"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>}
      </Panel>

      <Link to={`/tanks/${t.id}`} className={cn('group rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/60 lg:col-span-2 xl:col-span-1 xl:row-span-2 xl:self-stretch', !!t.alerts?.length && 'ring-2 ring-destructive/70')}>
        <Water relays={t.state?.relays} still={c.tone !== 'ok'} photo={photoUrl(t)} className="flex h-full min-h-56 flex-col justify-between gap-4 rounded-2xl p-4 pb-12 shadow-surface">
          <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 text-2xl font-semibold break-words">{t.name}</h2><span className="rounded-full bg-card text-card-foreground"><StatusBadge conn={c} /></span></div>
          <p className="flex items-center gap-1 text-sm font-medium">Open tank<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden /></p>
        </Water>
      </Link>

      <Panel Icon={Bell} title="Alerts" className="lg:col-span-2" action={<Link to="/alerts" className="rounded text-xs font-medium text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/60">Manage</Link>}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {(rules.data?.rules ?? []).map((r) => {
            const msg = firing.get(r.id)
            const [Icon, word, tone] = msg ? [AlertTriangle, 'Alerting', 'text-destructive'] : !r.enabled ? [CircleSlash, 'Off', 'text-muted-foreground'] : c.stale ? [Waves, 'Unknown', 'text-warning'] : [CheckCircle2, 'Normal', 'text-success']
            return (
              <li key={r.id} title={msg} className={cn('flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm', msg ? 'bg-destructive/10' : 'bg-muted/60')}>
                <span className="min-w-0 truncate">{r.name}</span><span className={cn('flex shrink-0 items-center gap-1.5 text-xs font-medium', tone)}>{word}<Icon className="size-4" aria-hidden /></span>
              </li>
            )
          })}
        </ul>
      </Panel>
    </div>
  )
}
