import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { expiryText, PRESETS, ttlFor, type PresetKey } from '@/lib/override'
import type { Window } from '@/lib/schedule'
import type { Relay } from '@/lib/status'

export type RelayPlan = { windows: Window[] | null; defaultState: 'on' | 'off' }
type Props = {
  name: string; relay: Relay; plan: RelayPlan; now: () => { sod: number; dow: number } | null
  disabled: boolean; busy: boolean
  onOverride: (state: 'on' | 'off', ttlSec: number) => void; onCancel: () => void; onRearm: () => void
}
const REASON: Record<string, string> = { cutoff_latched: 'cut off', config_invalid: 'config invalid', manual_hold: 'manual hold', fail_safe: 'fail-safe' }
const hours = (s: number) => (s >= 3600 ? `${Math.round((s / 3600) * 10) / 10} h` : `${Math.round(s / 60)} min`)

export function RelayCard({ name, relay, plan, now, disabled, busy, onOverride, onCancel, onRearm }: Props) {
  const [dialog, setDialog] = useState<'override' | 'rearm' | null>(null)
  const [preset, setPreset] = useState<PresetKey>('1h')
  const target = relay.on ? 'off' : 'on', verb = `Turn ${target}`
  const t = dialog === 'override' ? now() : null
  const ttl = t ? ttlFor(preset, plan.windows, t.sod, t.dow) : ttlFor(preset, null, 0, 0)
  const label = PRESETS.find((p) => p.key === preset)!.label
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base capitalize">{name}</h3>
          <Badge variant={relay.on ? 'default' : 'outline'}>{relay.on ? 'ON' : 'OFF'}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">{REASON[relay.reason] ?? relay.reason}</Badge>
          {relay.ceiling_s != null && <span>max on-time {hours(relay.ceiling_s)}</span>}
          {relay.override && <span>override {relay.override.state.toUpperCase()} for {hours(relay.override.ttl_s)}</span>}
          {busy && <span aria-live="polite">sending…</span>}
        </div>
        {relay.latched && (
          <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive">
            <AlertTriangle className="size-4 shrink-0" /> Cut off: maximum on-time reached. Check the equipment before re-arming.
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {relay.latched ? (
            <Button variant="destructive" size="lg" disabled={disabled || busy} onClick={() => setDialog('rearm')}>Re-arm</Button>
          ) : (
            <Button size="lg" variant="outline" disabled={disabled || busy} onClick={() => setDialog('override')}>{verb}</Button>
          )}
          {relay.override && <Button size="lg" variant="ghost" disabled={disabled || busy} onClick={onCancel}>Cancel override</Button>}
        </div>
      </CardContent>

      <Dialog open={dialog === 'override'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{verb} {name}</DialogTitle>
            <DialogDescription>A temporary override. The device enforces the time limit itself.</DialogDescription>
          </DialogHeader>
          <fieldset className="flex flex-col gap-1">
            <legend className="sr-only">How long</legend>
            {PRESETS.map((p) => (
              <label key={p.key} className="flex min-h-11 cursor-pointer items-center gap-2">
                <input type="radio" name={`ttl-${name}`} checked={preset === p.key} onChange={() => setPreset(p.key)} />
                {p.label}
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-muted-foreground">
            {t ? expiryText(plan.windows, plan.defaultState, t.sod, t.dow, ttl) : 'Device time is untrusted: cannot preview what happens afterwards.'}
          </p>
          <DialogFooter>
            <Button onClick={() => { onOverride(target, ttl); setDialog(null) }}>{verb} {preset === 'edge' ? 'until next change' : `for ${label}`}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'rearm'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Re-arm {name}?</DialogTitle>
            <DialogDescription>The safety cutoff stopped this relay. Re-arming lets it switch on again.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive" onClick={() => { onRearm(); setDialog(null) }}>Yes, re-arm {name}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
