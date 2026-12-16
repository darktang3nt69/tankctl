/** One switch per relay. The switch shows what the tank reports; a manual switch lasts an hour and then the schedule takes over. */
import { useState, type ReactNode } from 'react'
import { RELAY_ICON } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { reasonText, relayKind } from '@/lib/present'
import type { TankView } from '@/lib/status'
import { useCommand } from '@/lib/use-command'
import { cn } from '@/lib/utils'

const HOUR = 3600
const cap = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')
const DISRUPTIVE = ['pump', 'air', 'heater']                              // stopping these affects the animals, so ask first

export function Equipment({ t, under, timed }: { t: TankView; under?: (relay: string) => ReactNode; timed?: (relay: string) => boolean }) {
  const command = useCommand(t.id)
  const [asking, setAsking] = useState<string | null>(null)
  const usable = t.status === 'online' || t.status === 'degraded'
  const relays = Object.entries(t.state?.relays ?? {})
  const send = (name: string, on: boolean) => {
    const state = on ? 'on' : 'off'
    command.mutate({ relay: name, done: `${cap(name)} switched ${state} for 1 hour`, undo: name, run: () => api.override(t.id, name, state, HOUR) })
  }
  return (
    <div className="flex flex-col gap-1.5">
      {relays.length === 0 && <p className="text-sm text-muted-foreground">No equipment is set up on this tank yet.</p>}
      <ul className="flex flex-col gap-1.5">
        {relays.map(([name, r]) => {
          const Icon = RELAY_ICON[relayKind(name)], busy = !!t.pending?.[name], back = timed && !timed(name) ? 'back to normal' : 'back to schedule'
          return (
            <li key={name} className="flex flex-wrap items-center gap-x-2.5 rounded-lg bg-muted/60 px-2.5">
              <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg transition-colors', r.on ? 'bg-primary/15 text-primary' : 'bg-background text-muted-foreground')}><Icon className="size-4" aria-hidden /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{cap(name)}</p>
                <p className={cn('text-xs', r.latched ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">{busy ? 'Waiting for the tank…' : reasonText(r.reason)}</p>
                {r.override && <button type="button" className="min-h-6 rounded text-xs font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:opacity-50" disabled={!usable || busy} aria-label={`${cap(name)} ${back}`} onClick={() => command.mutate({ relay: name, done: `${cap(name)}: ${back}`, run: () => api.cancel(t.id, name) })}>{cap(back)}</button>}
              </div>
              <Switch label={cap(name)} checked={r.on} disabled={!usable || busy || r.latched}
                onChange={(on) => (!on && DISRUPTIVE.includes(relayKind(name)) ? setAsking(name) : send(name, on))} />
              {under?.(name)}
            </li>
          )
        })}
      </ul>
      <Dialog open={!!asking} onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Turn {asking?.replaceAll('_', ' ')} off?</DialogTitle>
            <DialogDescription>It stays off for 1 hour, then goes back to {asking && timed && !timed(asking) ? 'its usual setting' : 'its schedule'} by itself.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="lg" variant="outline" onClick={() => setAsking(null)}>Cancel</Button>
            <Button size="lg" variant="destructive" onClick={() => { if (asking) send(asking, false); setAsking(null) }}>Yes, turn {asking?.replaceAll('_', ' ')} off</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
