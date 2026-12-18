import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { RELAY_ICON } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { daySegments, feederProblems, maxLimitHours, pinChanges, PIN_NOTES, pinProblems, relayProblems, RELAY_PINS, TDS_PINS, type ConfigDoc, type PinTest, type RelayDoc } from '@/lib/edit'
import { FeederFields } from './FeederFields'
import { Confirm } from '@/components/settings'
import { hhmm, usePrefs } from '@/lib/prefs'
import { relayKind } from '@/lib/present'
import type { Window } from '@/lib/schedule'
import { cn } from '@/lib/utils'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DAY_SETS = [['Every day', 127], ['Weekdays', 31], ['Weekends', 96]] as const
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')

function Week({ windows, name }: { windows: Window[]; name: string }) {
  return (
    <div className="flex flex-col gap-0.5" role="img" aria-label={`${name}: weekly on-times, as set in the windows below`}>
      {DAYS.map((d, dow) => (
        <div key={d} className="flex items-center gap-2">
          <span className="w-8 text-xs text-muted-foreground">{d.slice(0, 3)}</span>
          <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            {daySegments(windows, dow).map(([a, b]) => <span key={a} className="absolute inset-y-0 bg-primary" style={{ left: `${a / 14.4}%`, width: `${(b - a) / 14.4}%` }} />)}
          </div>
        </div>
      ))}
      <div className="flex justify-between pl-10 font-mono text-xs text-muted-foreground"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>
  )
}

function PinSelect({ label, value, pins, onChange }: { label: string; value: number; pins: number[]; onChange: (gpio: number) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm text-muted-foreground">{label}
      <select aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-40 rounded-lg border border-input bg-transparent px-3 font-mono text-sm text-foreground dark:bg-input/30">
        {(pins.includes(value) ? pins : [value, ...pins]).map((p) => <option key={p} value={p}>GPIO {p}</option>)}
      </select>
    </label>
  )
}

type Live = Record<string, { on: boolean; override?: unknown }>
type Test = { to: 'on' | 'off'; off: boolean; busy?: boolean; run: () => void }
type Part = 'schedule' | 'pins'        // no part: both, in one editor

function RelayEditor({ relay, part, problems, test, onChange }: { relay: RelayDoc; part?: Part; problems: string[]; test?: Test; onChange: (r: RelayDoc) => void }) {
  const [{ clock }] = usePrefs(), times = part !== 'pins', wiring = part !== 'schedule'
  const name = cap(relay.name), windows = relay.schedule?.windows ?? []
  const setWindows = (ws: Window[]) => onChange({ ...relay, schedule: ws.length ? { ...relay.schedule, windows: ws } : null })
  const setWindow = (i: number, patch: Partial<Window>) => setWindows(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)))
  const Icon = RELAY_ICON[relayKind(relay.name)]
  return (
    <Card className={cn('py-0', problems.length > 0 && 'ring-destructive')}>
      <CardContent className="flex flex-col gap-4 p-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon className="size-5 text-muted-foreground" aria-hidden />{name}</h2>
        {wiring && relay.gpio != null && <PinSelect label={`${name} output pin`} value={relay.gpio} pins={RELAY_PINS} onChange={(gpio) => onChange({ ...relay, gpio })} />}
        {wiring && PIN_NOTES[relay.gpio ?? -1] && <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{PIN_NOTES[relay.gpio!]}</p>}
        {wiring && test && <Button variant="outline" size="lg" className="w-fit" loading={test.busy} disabled={test.off} onClick={test.run}>Test: turn {name} {test.to} for 3 s</Button>}
        {times && relay.mode === 'manual' && <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">Held manually on the device, so the schedule is not being used.</p>}

        {times && <>
        <div role="group" aria-label={`${name} runs`} className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {([['on', 'Always on'], ['off', 'Always off'], ['schedule', 'On a schedule']] as const).map(([k, label]) => {
            const picked = (windows.length ? 'schedule' : relay.default_state) === k
            return <Button key={k} variant={picked ? 'default' : 'ghost'} size="lg" aria-pressed={picked}
              onClick={() => (k === 'schedule' ? !windows.length && setWindows([{ on: '09:00', off: '17:00', days: 127 }]) : onChange({ ...relay, schedule: null, default_state: k }))}>{label}</Button>
          })}
        </div>
        {windows.length > 0 && <Week windows={windows} name={name} />}

        {windows.map((w, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex items-end gap-2">
              {(['on', 'off'] as const).map((k) => (
                <label key={k} className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-muted-foreground">
                  Turn {k}
                  <Input type="time" className="h-11 font-mono text-foreground" aria-label={`${name} window ${i + 1} ${k}`} value={w[k]} onChange={(e) => setWindow(i, { [k]: e.target.value })} />
                  {clock === '12h' && w[k] && <span className="text-xs">{hhmm(w[k], '12h')}</span>}
                </label>
              ))}
              <Button variant="ghost" size="icon" aria-label={`Remove ${name} window ${i + 1}`} onClick={() => setWindows(windows.filter((_, j) => j !== i))}><Trash2 className="size-5" aria-hidden /></Button>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {DAYS.map((d, dow) => {
                const on = !!(w.days >> dow & 1)
                return (
                  <button key={d} type="button" aria-pressed={on} aria-label={`${name} window ${i + 1} ${d}`} onClick={() => setWindow(i, { days: w.days ^ (1 << dow) })}
                    className={cn('h-11 rounded-md border text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/60', on ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted')}>
                    {d.slice(0, 2)}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {DAY_SETS.map(([label, days]) => (
                <Button key={label} variant={w.days === days ? 'secondary' : 'ghost'} size="sm" aria-pressed={w.days === days} aria-label={`${name} window ${i + 1}: ${label.toLowerCase()}`} onClick={() => setWindow(i, { days })}>{label}</Button>
              ))}
            </div>
            {w.on > w.off && w.off && <p className="text-xs text-muted-foreground">Runs overnight, into the next day.</p>}
          </div>
        ))}

        {windows.length > 0 && (
          <Button variant="outline" size="lg" disabled={windows.length >= 4} onClick={() => setWindows([...windows, { on: '09:00', off: '17:00', days: 127 }])}>
            <Plus aria-hidden />{windows.length >= 4 ? 'Four windows is the maximum' : 'Add time window'}
          </Button>
        )}

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Safety auto-off (hours)</span>
          <span className="text-xs text-muted-foreground">Switches it off after this long, even if the schedule says on. Up to {maxLimitHours(relay.kind)} h.{relay.kind === 'pump' && ' Leave empty for no limit.'}{relay.kind === 'light' && ' Always on is not cut off at 16 hours.'}</span>
          <Input type="number" inputMode="decimal" min="0.5" step="0.5" max={maxLimitHours(relay.kind)} className="h-11 w-32 font-mono text-foreground" aria-label={`${name} auto-off in hours`}
            value={relay.ceiling_s == null ? '' : relay.ceiling_s / 3600} onChange={(e) => onChange({ ...relay, ceiling_s: e.target.value === '' ? null : Math.round(Number(e.target.value) * 3600) })} />
        </label>
        </>}

        {problems.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

type Props = { doc: ConfigDoc; part?: Part; blocked: string | null; saving: boolean; onSave: (doc: ConfigDoc) => void; relays?: Live; onTest?: (name: string, to: 'on' | 'off') => void; onTry?: (t: PinTest) => void; testing?: string; trying?: number }

export function ScheduleEditor({ doc, part, blocked, saving, onSave, relays, onTest, onTry, testing, trying }: Props) {
  const [draft, setDraft] = useState<{ base: string; doc: ConfigDoc } | null>(null)
  const current = JSON.stringify(doc)
  if (draft && JSON.stringify(draft.doc) === current) setDraft(null)          // saved (or undone by hand): follow the server again
  const shown = draft?.doc ?? doc
  const dirty = draft !== null
  const stale = dirty && draft.base !== current
  const [confirming, setConfirming] = useState(false)
  const times = part !== 'pins', wiring = part !== 'schedule'
  const problems = shown.relays.map((r) => [...(wiring ? pinProblems(shown, r.name) : []), ...(times ? relayProblems(r, shown.ack?.generic_unbounded) : [])])
  const tds = wiring ? shown.sensors?.find((s) => s.kind === 'tds_adc') : undefined, tdsProblems = tds ? pinProblems(shown, tds.id) : []
  const moved = pinChanges(doc, shown)
  const feeder = shown.feeder, feederBad = wiring && feeder ? [...pinProblems(shown, 'feeder'), ...feederProblems(feeder)] : []
  const edit = (next: ConfigDoc) => setDraft({ base: draft?.base ?? current, doc: next })
  const freePin = () => RELAY_PINS.find((p) => !PIN_NOTES[p] && p !== 4 && ![...shown.relays, ...(shown.sensors ?? [])].some((x) => x.gpio === p)) ?? RELAY_PINS[0]
  const why = stale ? 'Settings changed elsewhere while you were editing. Discard to load them.' : blocked
  useEffect(() => {
    if (!dirty) return
    const unload = (e: BeforeUnloadEvent) => e.preventDefault()
    const click = (e: MouseEvent) => {
      if ((e.target as Element).closest('a[href]') && !confirm('Leave without saving your schedule changes?')) { e.preventDefault(); e.stopPropagation() }
    }
    addEventListener('beforeunload', unload)
    document.addEventListener('click', click, true)
    return () => { removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true) }
  }, [dirty])
  // ponytail: the browser Back button is not caught; that needs react-router's data router and useBlocker
  return (
    <div className="flex flex-col gap-4">
      <div className={cn('grid items-start gap-4 lg:grid-cols-2', part === 'pins' && 'xl:grid-cols-3')}>
        {shown.relays.map((r, i) => (
          <RelayEditor key={r.name} relay={r} part={part} problems={problems[i]}
            test={relays?.[r.name] && onTest ? { to: relays[r.name].on ? 'off' : 'on', off: !!blocked || !!relays[r.name].override || r.gpio !== doc.relays[i]?.gpio, busy: testing === r.name, run: () => onTest(r.name, relays[r.name].on ? 'off' : 'on') } : undefined} onChange={(next) => setDraft({ base: draft?.base ?? current, doc: { ...shown, relays: shown.relays.map((x, j) => (j === i ? next : x)) } })} />
        ))}
      {tds && (
        <Card className={cn('py-0', tdsProblems.length > 0 && 'ring-destructive')}>
          <CardContent className="flex flex-col gap-2 p-4">
            <PinSelect label="TDS sensor pin" value={tds.gpio} pins={TDS_PINS} onChange={(gpio) => setDraft({ base: draft?.base ?? current, doc: { ...shown, sensors: shown.sensors!.map((s) => (s.id === tds.id ? { ...s, gpio } : s)) } })} />
            {tdsProblems.map((p) => <p key={p} role="alert" className="text-sm text-destructive">{p}</p>)}
          </CardContent>
        </Card>
      )}
      {wiring && <Card className={cn('py-0', feederBad.length > 0 && 'ring-destructive')}>
        <CardContent className="flex flex-col gap-3 p-4">
          <h2 className="text-lg font-semibold">Feeder</h2>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={!!feeder}
            onChange={(ev) => edit({ ...shown, feeder: ev.target.checked ? doc.feeder ?? { gpio: freePin(), start: 0, angle: 90, portions: 1 } : undefined })} />This tank has a feeder servo</label>
          {feeder && <FeederFields feeder={feeder} onChange={(next) => edit({ ...shown, feeder: next })} onTry={onTry} tryOff={!!blocked} trying={trying} />}
          {feederBad.map((p) => <p key={p} role="alert" className="text-sm text-destructive">{p}</p>)}
          {feeder && <p className="text-sm text-muted-foreground">The Feed button on the tank page also runs the feeder. Test servo uses the values shown, saved or not.</p>}
        </CardContent>
      </Card>}
      </div>
      <Confirm open={confirming} title="Change output pins?" description="Move the wires to match, with the tank's power off. Until they match, the app can show a relay as on while something else, or nothing, is switched." confirm="Yes, change the pins"
        onClose={() => setConfirming(false)} onConfirm={() => { setConfirming(false); onSave(shown) }}>
        <ul className="font-mono text-sm">{moved.map((m) => <li key={m}>{m}</li>)}</ul>
      </Confirm>
      <div className="sticky bottom-14 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3 lg:bottom-0">
        {why && <p className="mr-auto text-sm text-warning">{why}</p>}
        <Button variant="ghost" size="lg" disabled={!dirty} onClick={() => setDraft(null)}>Discard</Button>
        <Button size="lg" loading={saving} disabled={!dirty || !!why || problems.some((p) => p.length > 0) || tdsProblems.length > 0 || feederBad.length > 0} onClick={() => (moved.length ? setConfirming(true) : onSave(shown))}>Save changes</Button>
      </div>
    </div>
  )
}
