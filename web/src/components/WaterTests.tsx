/** The water tests logged as notes: the latest value of each measure and how it has moved. */
import type { EventRow } from '@/lib/api'
import { trend } from '@/lib/present'
import { dayLabel } from '@/lib/status'
import { MEASURES, WATER } from '@/lib/water'
import { Trend } from '@/components/bits'

export function WaterTests({ notes }: { notes: EventRow[] }) {
  const tests = notes.filter((e) => e.data.kind === 'water_test').reverse()            // the hub sends the newest first
  if (!tests.length) return null
  return (
    <section aria-labelledby="water-tests" className="rounded-2xl bg-card p-4 shadow-surface sm:p-5">
      <h2 id="water-tests" className="mb-2 text-lg font-semibold">Water tests</h2>
      <ul className="flex flex-col divide-y">
        {MEASURES.map((m) => {
          // trend() draws any number over time: the measure travels in its `tds` field
          const points = tests.flatMap((e) => (typeof e.data[m] === 'number' ? [{ ts: Date.parse(e.t) / 1000, water_temp: null, tds: e.data[m] as number, t: e.t }] : []))
          const last = points.at(-1)
          return last && (
            <li key={m} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
              <div><h3 className="text-sm text-muted-foreground">{WATER[m].label}</h3>
              <p className="font-mono text-2xl font-semibold">{last.tds}{WATER[m].unit && <span className="ml-1 text-base font-normal text-muted-foreground">{WATER[m].unit}</span>}</p>
              <p className="text-xs text-muted-foreground">{dayLabel(last.t, Date.now())}</p></div>
              {points.length > 1 && <Trend data={trend(points, 'tds')} unit={WATER[m].unit} label={`Last ${points.length} tests`} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
