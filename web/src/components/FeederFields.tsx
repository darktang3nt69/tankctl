import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { feederProblems, PIN_NOTES, RELAY_PINS, type FeederDoc, type PinTest } from '@/lib/edit'

const FIELDS = [['start', 'Start position (degrees)', 0, 179], ['angle', 'Rotation (degrees)', 1, 180], ['portions', 'Swings per feed', 1, 5]] as const

/** Where the servo rests, how far it turns and how often; used at first setup and when editing. */
export function FeederFields({ feeder, onChange, onTry, tryOff, trying }: { feeder: FeederDoc; onChange: (f: FeederDoc) => void; onTry?: (t: PinTest) => void; tryOff?: boolean; trying?: number }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">Feeder servo pin
          <select aria-label="Feeder servo pin" className="h-11 w-32 rounded-lg border border-input bg-transparent px-3 text-sm text-foreground dark:bg-input/30" value={feeder.gpio} onChange={(e) => onChange({ ...feeder, gpio: Number(e.target.value) })}>
            {RELAY_PINS.map((p) => <option key={p} value={p}>GPIO {p}</option>)}
          </select>
        </label>
        {PIN_NOTES[feeder.gpio] && <p className="basis-full rounded-lg bg-warning/15 p-3 text-sm text-warning">{PIN_NOTES[feeder.gpio]}</p>}
        {FIELDS.map(([k, label, min, max]) => (
          <label key={k} className="flex flex-col gap-1 text-sm text-muted-foreground">{label}
            <Input type="number" min={min} max={max} className="h-11 w-32 font-mono text-foreground" value={(k === 'start' ? feeder.start ?? 0 : feeder[k]) || (k === 'start' ? 0 : '')} onChange={(e) => onChange({ ...feeder, [k]: Math.trunc(Number(e.target.value)) })} />
          </label>
        ))}
        {onTry && <Button type="button" variant="outline" size="lg" loading={trying === feeder.gpio} disabled={tryOff || feederProblems(feeder).length > 0} onClick={() => onTry({ type: 'feeder', ...feeder, start: feeder.start ?? 0 })}>Test servo</Button>}
      </div>
      <p className="text-sm text-muted-foreground">The servo waits at the start position, turns by the rotation and comes back, once per swing. A standard servo moves within 0 to 180 degrees; it cannot spin full turns.</p>
    </div>
  )
}
