import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { RELAY_ICON } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Hint } from '@/components/ui/hint'
import { Input } from '@/components/ui/input'
import { Pill } from '@/components/motion'
import { feederProblems, maxLimitHours, pinChanges, PIN_NOTES, pinProblems, relayProblems, RELAY_PINS, TDS_PINS, type ConfigDoc, type PinTest, type RelayDoc } from '@/lib/edit'
import { FeederFields } from './FeederFields'
import { Confirm } from '@/components/settings'
import { hhmm, usePrefs } from '@/lib/prefs'
import { relayKind } from '@/lib/present'
import type { Window } from '@/lib/schedule'
import { cn } from '@/lib/utils'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll('_', ' ')

function PinSelect({ label, value, pins, onChange }: { label: string; value: number; pins: number[]; onChange: (gpio: number) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm text-muted-foreground">{label}
      <select aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-32 rounded-lg border border-input bg-transparent px-3 text-sm text-foreground dark:bg-input/12">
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
      <CardContent className="flex flex-col gap-3 p-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon className="size-5 text-muted-foreground" aria-hidden />{name}</h2>
        {wiring && <div className="flex flex-wrap items-end gap-3">
          {relay.gpio != null && <PinSelect label={`${name} output pin`} value={relay.gpio} pins={RELAY_PINS} onChange={(gpio) => onChange({ ...relay, gpio })} />}
          {test && <Button variant="outline" size="lg" className="w-fit" loading={test.busy} disabled={test.off} onClick={test.run}>Test: turn {name} {test.to} for 3 s</Button>}
        </div>}
        {wiring && PIN_NOTES[relay.gpio ?? -1] && <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{PIN_NOTES[relay.gpio!]}</p>}
        {times && relay.mode === 'manual' && <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">Held manually on the device, so the schedule is not being used.</p>}

        {times && <>
        <div role="group" aria-label={`${name} runs`} className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {([['on', 'Always on'], ['off', 'Always off'], ['schedule', 'On a schedule']] as const).map(([k, label]) => {
            const picked = (windows.length ? 'schedule' : relay.default_state) === k
            return <Button key={k} variant="ghost" className={cn('relative isolate h-auto min-h-9 px-1 leading-tight whitespace-normal', picked && 'text-primary-foreground hover:bg-transparent hover:text-primary-foreground dark:hover:bg-transparent')} aria-pressed={picked}
              onClick={() => (k === 'schedule' ? !windows.length && setWindows([{ on: '09:00', off: '17:00', days: 127 }]) : onChange({ ...relay, schedule: null, default_state: k }))}>{picked && <Pill group={`runs-${relay.name}`} className="bg-primary shadow-sm" />}{label}</Button>
          })}
        </div>
        {windows.map((w, i) => (
          <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-1">
              {(['on', 'off'] as const).map((k, n) => (
                <span key={k} className="contents">
                  {n === 1 && <span className="text-muted-foreground" aria-hidden>to</span>}
                  <Input type="time" title={clock === '12h' && w[k] ? hhmm(w[k], '12h') : undefined} className="h-9 w-28 font-mono text-foreground" aria-label={`${name} window ${i + 1} ${k}`} value={w[k]} onChange={(e) => setWindow(i, { [k]: e.target.value })} />
                </span>
              ))}
            </div>
            <div className="flex w-full gap-0.5 sm:w-auto">
              {DAYS.map((d, dow) => {
                const on = !!(w.days >> dow & 1)
                return (
                  <button key={d} type="button" aria-pressed={on} aria-label={`${name} window ${i + 1} ${d}`} title={d} onClick={() => setWindow(i, { days: w.days ^ (1 << dow) })}
                    className={cn('press h-11 min-w-0 flex-1 sm:size-9 sm:flex-none rounded-md text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60', on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/70')}>
                    {d[0]}
                  </button>
                )
              })}
            </div>
            <Button variant="destructive" size="icon" aria-label={`Remove ${name} window ${i + 1}`} onClick={() => setWindows(windows.filter((_, j) => j !== i))}><Trash2 className="size-4" aria-hidden /></Button>
            {w.on > w.off && w.off && <p className="basis-full text-xs text-muted-foreground">Runs overnight, into the next day.</p>}
          </div>
        ))}

        {windows.length > 0 && (
          <Button variant="outline" size="sm" className="w-fit" disabled={windows.length >= 4} onClick={() => setWindows([...windows, { on: '09:00', off: '17:00', days: 127 }])}>
            <Plus aria-hidden />{windows.length >= 4 ? 'Four windows is the maximum' : 'Add window'}
          </Button>
        )}

        <div className="flex items-center gap-1 border-t pt-3 text-sm">
        <label className="flex items-center gap-2">
          Safety auto-off
          <Input type="number" inputMode="decimal" min="0.5" step="0.5" max={maxLimitHours(relay.kind)} className="h-9 w-20 font-mono text-foreground" aria-label={`${name} auto-off in hours`}
            value={relay.ceiling_s == null ? '' : relay.ceiling_s / 3600} onChange={(e) => onChange({ ...relay, ceiling_s: e.target.value === '' ? null : Math.round(Number(e.target.value) * 3600) })} />
          hours
        </label>
        <Hint label={`About ${name} auto-off`}>{`Switches it off after this long, even if the schedule says on. Up to ${maxLimitHours(relay.kind)} h.${relay.kind === 'pump' ? ' Leave empty for no limit.' : ''}${relay.kind === 'light' ? ' Always on is not cut off at 16 hours.' : ''}`}</Hint>
        </div>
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
  const [leaving, setLeaving] = useState<HTMLAnchorElement | null>(null), pass = useRef(false)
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
      const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]')
      if (a && !pass.current) { e.preventDefault(); e.stopPropagation(); setLeaving(a) }
    }
    addEventListener('beforeunload', unload)
    document.addEventListener('click', click, true)
    return () => { removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true) }
  }, [dirty])
  // ponytail: the browser Back button is not caught; that needs react-router's data router and useBlocker
  return (
    <div className="flex flex-col gap-4">
      <div className="@container">
      <div className="grid items-start gap-4 @2xl:grid-cols-2">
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
      {wiring && <Card className={cn('py-0 @2xl:col-span-2', feederBad.length > 0 && 'ring-destructive')}>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 className="text-lg font-semibold">Feeder</h2>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={!!feeder}
            onChange={(ev) => edit({ ...shown, feeder: ev.target.checked ? doc.feeder ?? { gpio: freePin(), start: 0, angle: 90, portions: 1 } : undefined })} />This tank has a feeder servo</label>
          </div>
          {feeder && <FeederFields feeder={feeder} onChange={(next) => edit({ ...shown, feeder: next })} onTry={onTry} tryOff={!!blocked} trying={trying} />}
          {feederBad.map((p) => <p key={p} role="alert" className="text-sm text-destructive">{p}</p>)}
          {feeder && <p className="text-sm text-muted-foreground">The Feed button on the tank page also runs the feeder. Test servo uses the values shown, saved or not.</p>}
        </CardContent>
      </Card>}
      </div>
      </div>
      <Confirm open={!!leaving} title="Leave without saving?" description="Your changes to this tank’s settings are not saved yet. Leave now and they are lost." confirm="Leave without saving" cancel="Keep editing" danger
        onClose={() => setLeaving(null)} onConfirm={() => { const a = leaving!; setLeaving(null); pass.current = true; a.click(); pass.current = false }} />
      <Confirm open={confirming} title="Change output pins?" description="Move the wires to match, with the tank’s power off. Until they match, the app can show a relay as on while something else, or nothing, is switched." confirm="Yes, change the pins"
        onClose={() => setConfirming(false)} onConfirm={() => { setConfirming(false); onSave(shown) }}>
        <ul className="font-mono text-sm">{moved.map((m) => <li key={m}>{m}</li>)}</ul>
      </Confirm>
      <div data-savebar className="sticky bottom-14 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3 lg:bottom-0">
        {why && <p className="mr-auto text-sm text-warning">{why}</p>}
        <Button variant="outline" size="lg" disabled={!dirty} onClick={() => setDraft(null)}>Discard</Button>
        <Button size="lg" loading={saving} disabled={!dirty || !!why || problems.some((p) => p.length > 0) || tdsProblems.length > 0 || feederBad.length > 0} onClick={() => (moved.length ? setConfirming(true) : onSave(shown))}>Save changes</Button>
      </div>
    </div>
  )
}
