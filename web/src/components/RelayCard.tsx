import { usePrefs } from '@/lib/prefs'
import { useEffect, useState } from 'react'
import { AlertTriangle, Timer } from 'lucide-react'
import { RELAY_ICON } from '@/components/icons'
import { DayDial } from '@/components/widgets'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { hhmm } from '@/lib/prefs'
import { expiryText, PRESETS, ttlFor, type PresetKey } from '@/lib/override'
import { leftText, nextChangeText, reasonText, relayKind } from '@/lib/present'
import type { Window } from '@/lib/schedule'
import type { Relay } from '@/lib/status'
import { cn } from '@/lib/utils'

export type RelayPlan = { windows: Window[] | null; defaultState: 'on' | 'off' }
type Props = {
  name: string; relay: Relay; plan: RelayPlan; now: () => { sod: number; dow: number } | null
  disabled: boolean; busy: boolean
  onOverride: (state: 'on' | 'off', ttlSec: number) => void; onCancel: () => void; onRearm: () => void
}
const days = (bits: number) => (bits === 127 ? 'every day' : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].filter((_, i) => (bits >> i) & 1).join(' '))
const hours = (s: number) => (s >= 3600 ? `${Math.round((s / 3600) * 10) / 10} h` : `${Math.round(s / 60)} min`)

export function RelayCard({ name, relay, plan, now, disabled, busy, onOverride, onCancel, onRearm }: Props) {
  const [dialog, setDialog] = useState<'override' | 'rearm' | null>(null)
  const [{ clock: clockPref }] = usePrefs()
  const [preset, setPreset] = useState<PresetKey>('1h')
  const title = name.replaceAll('_', ' ')
  const until = relay.override?.until
  const [, tick] = useState(0)
  useEffect(() => {                                                     // re-render while a countdown is showing
    if (!until) return
    const id = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(id)
  }, [until])
  const target = relay.on ? 'off' : 'on', verb = `Turn ${target}`
  const clock = now()
  const ttl = clock ? ttlFor(preset, plan.windows, clock.sod, clock.dow) : ttlFor(preset, null, 0, 0)
  const label = PRESETS.find((p) => p.key === preset)!.label
  const next = !relay.override && !relay.latched && relay.mode !== 'manual' && clock ? nextChangeText(plan.windows, clock.sod, clock.dow, clockPref) : null
  const Icon = RELAY_ICON[relayKind(name)]
  return (
    <Card className={cn('py-0 transition duration-300 motion-safe:hover:-translate-y-0.5', relay.latched ? 'ring-destructive' : relay.on && 'bg-linear-to-br from-success/12 to-card to-60% ring-success/35')}>
      <CardContent className="flex h-full flex-col gap-4 p-4">
        <div className="flex items-start gap-3">
          <span className={cn('grid size-12 shrink-0 place-items-center rounded-2xl transition-colors duration-200', relay.on ? 'bg-success text-success-foreground' : 'bg-muted text-muted-foreground')}>
            <Icon className={cn('size-6', relay.on && relayKind(name) === 'pump' && 'sway')} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold capitalize">{title}</h3>
            <p className="text-sm text-muted-foreground">{reasonText(relay.reason)}</p>
          </div>
          <span className={cn('rounded-full px-3 py-0.5 font-mono text-lg font-semibold', relay.on ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>{relay.on ? 'On' : 'Off'}</span>
        </div>

        <div className="flex items-center gap-4">
        {clock && <DayDial windows={plan.windows} always={plan.defaultState} dow={clock.dow} sod={clock.sod} />}
        <div className="flex min-h-5 min-w-0 flex-1 flex-col gap-1 text-sm text-muted-foreground">
          {!!plan.windows?.length && (
            <ul aria-label="Schedule" className="mb-1 flex flex-col gap-0.5 font-mono text-foreground">
              {plan.windows.map((w) => <li key={`${w.on}${w.off}${w.days}`}>{`${hhmm(w.on, clockPref)} to ${hhmm(w.off, clockPref)}, ${days(w.days)}`}</li>)}
            </ul>
          )}
          {!plan.windows?.length && <><span className="text-foreground">{plan.defaultState === 'on' ? 'Normally on, day and night' : 'Normally off'}</span><span>No schedule set</span></>}
          {next && <span>{next}</span>}
          {relay.override && <span className="flex items-center gap-1 text-foreground"><Timer className="size-4" aria-hidden />{until ? `Forced ${relay.override.state}, ${leftText(until - Date.now() / 1000)}` : `Switched ${relay.override.state} manually for ${hours(relay.override.ttl_s)}`}</span>}
          {relay.ceiling_s != null && <span>Auto-off after {hours(relay.ceiling_s)}</span>}
          {busy && <span className="sr-only" aria-live="polite">Sending…</span>}
        </div>
        </div>

        {relay.latched && (
          <div role="alert" className="flex gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {relay.ceiling_s != null ? `Switched off because it ran past its ${hours(relay.ceiling_s)} auto-off time.` : 'Switched off by its safety limit.'} Check the equipment, then press Re-enable. To allow longer runs, change the auto-off under Tank's settings, Schedule.
          </div>
        )}

        <div className="mt-auto flex flex-wrap gap-2">
          {relay.latched ? (
            <Button variant="destructive" size="lg" className="flex-1" disabled={disabled || busy} onClick={() => setDialog('rearm')}>Re-enable</Button>
          ) : (
            <Button size="lg" className="flex-1" variant={relay.on ? 'outline' : 'default'} loading={busy} disabled={disabled} onClick={() => setDialog('override')}>{verb}</Button>
          )}
          {relay.override && <Button size="lg" variant="secondary" disabled={disabled || busy} onClick={onCancel}>{plan.windows?.length ? 'Back to schedule' : 'Back to normal'}</Button>}
        </div>
      </CardContent>

      <Dialog open={dialog === 'override'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{verb} {title}</DialogTitle>
            <DialogDescription>For a limited time. The device enforces the limit itself, even if this page is closed.</DialogDescription>
          </DialogHeader>
          <fieldset className="grid grid-cols-3 gap-2">
            <legend className="sr-only">How long</legend>
            {PRESETS.filter((p) => p.key !== 'edge' || (clock && plan.windows?.length)).map((p) => (
              <label key={p.key} className={cn('flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-3 text-center text-sm font-medium transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
                preset === p.key ? 'border-primary bg-primary/10' : 'hover:bg-muted', p.key === 'edge' && 'col-span-3')}>
                <input type="radio" className="sr-only" name={`ttl-${name}`} checked={preset === p.key} onChange={() => setPreset(p.key)} />
                {p.label}
              </label>
            ))}
          </fieldset>
          <p className="rounded-lg bg-muted p-3 text-sm first-letter:uppercase">
            {clock ? expiryText(plan.windows, plan.defaultState, clock.sod, clock.dow, ttl, clockPref) : 'The device clock is not trusted, so what happens afterwards cannot be predicted.'}
          </p>
          <DialogFooter>
            <Button size="lg" onClick={() => { onOverride(target, ttl); setDialog(null) }}>{verb} {preset === 'edge' ? 'until next change' : `for ${label}`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'rearm'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Re-enable {title}?</DialogTitle>
            <DialogDescription>It was switched off automatically after its time limit. Re-enabling lets it switch on again.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="lg" variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            <Button size="lg" variant="destructive" onClick={() => { onRearm(); setDialog(null) }}>Yes, re-enable {name}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
