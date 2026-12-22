import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { feederProblems, PIN_NOTES, RELAY_PINS, type ConfigDoc, type FeederDoc, type PinTest, type RelayDoc } from '@/lib/edit'
import { FeederFields } from './FeederFields'

type Wiring = { name: 'light' | 'pump'; label: string; gpio: number; rest: 'on' | 'off'; ceiling_s: number | null }
const RELAYS: Wiring[] = [
  { name: 'light', label: 'Light', gpio: 26, rest: 'off', ceiling_s: 57600 },
  { name: 'pump', label: 'Pump', gpio: 27, rest: 'on', ceiling_s: null },
]
const select = 'h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-foreground dark:bg-input/12'
const check = 'flex min-h-11 items-center gap-2 text-sm'

/** A tank that was just accepted has no settings: ask only what depends on its wiring. */
export function FirstSetup({ id, tz, saving, onSave, onTry, trying }: { id: string; tz: string; saving: boolean; onSave: (doc: ConfigDoc) => void; onTry?: (t: PinTest) => void; trying?: number }) {
  const [relays, setRelays] = useState(RELAYS.map((r) => ({ ...r, on: true, pin: r.gpio, contact: 'NO' })))
  const [coil, setCoil] = useState('LOW')
  const [temp, setTemp] = useState(false)
  const [feeder, setFeeder] = useState<FeederDoc | null>(null)
  const patch = (i: number, p: Partial<(typeof relays)[number]>) => setRelays(relays.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const used = relays.filter((r) => r.on)
  const pins = [...used.map((r) => r.pin), ...(feeder ? [feeder.gpio] : []), ...(temp ? [23] : [])]
  const problem = !used.length ? 'Pick at least one relay.' : new Set(pins).size < pins.length ? 'Two things are on the same pin.' : (feeder && feederProblems(feeder)[0]) || null

  const doc = () => ({
    schema: 1, device: { id, tz },
    relays: used.map((r): RelayDoc => ({ name: r.name, kind: r.name, gpio: r.pin, coil_active: coil, contact: r.contact, default_state: r.rest, fail_safe: r.rest, ceiling_s: r.ceiling_s, mode: 'auto', schedule: null }) as RelayDoc),
    ...(feeder ? { feeder } : {}),
    sensors: temp ? [{ id: 'water_temp', kind: 'ds18b20', gpio: 23 }] : [],
  })

  return (
    <Card className="py-0">
      <CardContent className="flex max-w-xl flex-col gap-4 p-4">
        <h2 className="text-lg font-semibold">Set up this tank</h2>
        <p className="text-sm text-muted-foreground">Say what is wired to the board. Keep mains loads unplugged until you have tested each relay. Pins and schedules can be changed afterwards.</p>
        {relays.map((r, i) => (
          <fieldset key={r.name} className="flex flex-col gap-2 rounded-lg border p-3">
            <label className={check}><input type="checkbox" className="size-4 accent-primary" checked={r.on} onChange={(e) => patch(i, { on: e.target.checked })} />{r.label}</label>
            {r.on && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">{r.label} output pin
                  <select aria-label={`${r.label} output pin`} className={select} value={r.pin} onChange={(e) => patch(i, { pin: Number(e.target.value) })}>
                    {RELAY_PINS.map((p) => <option key={p} value={p}>GPIO {p}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm text-muted-foreground">{r.label} is wired to
                  <select className={select} value={r.contact} onChange={(e) => patch(i, { contact: e.target.value })}>
                    <option value="NO">NO (normally open)</option><option value="NC">NC (normally closed)</option>
                  </select>
                </label>
              </div>
            )}
            {r.on && PIN_NOTES[r.pin] && <p className="rounded-lg bg-warning/15 p-3 text-sm text-warning">{PIN_NOTES[r.pin]}</p>}
            {r.on && onTry && <Button type="button" variant="outline" size="lg" className="w-fit" loading={trying === r.pin} onClick={() => onTry({ type: 'relay', gpio: r.pin, coil_active: coil, contact: r.contact })}>Test {r.label.toLowerCase()}</Button>}
          </fieldset>
        ))}
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">Relay board switches on when the pin is
          <select className={select} value={coil} onChange={(e) => setCoil(e.target.value)}>
            <option value="LOW">LOW (most relay boards)</option><option value="HIGH">HIGH</option>
          </select>
        </label>
        <label className={check}><input type="checkbox" className="size-4 accent-primary" checked={temp} onChange={(e) => setTemp(e.target.checked)} />Temperature probe (GPIO 23)</label>
        {onTry && <p className="text-sm text-muted-foreground">Test switches it for about 6 seconds. With the right choices it comes on once, for 3 seconds. If it is on before and after instead, change LOW/HIGH or NO/NC.</p>}
        <fieldset className="flex flex-col gap-2 rounded-lg border p-3">
          <label className={check}><input type="checkbox" className="size-4 accent-primary" checked={!!feeder} onChange={(e) => setFeeder(e.target.checked ? { gpio: 25, start: 0, angle: 90, portions: 1 } : null)} />Feeder servo</label>
          {feeder && <FeederFields feeder={feeder} onChange={setFeeder} onTry={onTry} trying={trying} />}
        </fieldset>
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button size="lg" className="w-fit" loading={saving} disabled={!!problem} onClick={() => onSave(doc())}>Set up this tank</Button>
      </CardContent>
    </Card>
  )
}
