import { RANGES, type ChartModel, type RangeId } from '@/lib/chart'
import { cn } from '@/lib/utils'

export function RangePicker({ value, onChange }: { value: RangeId; onChange: (r: RangeId) => void }) {
  return (
    <div role="radiogroup" aria-label="Time range" className="flex w-fit gap-1 rounded-xl bg-muted p-1">
      {RANGES.map((r) => (
        <label key={r.id} className={cn('flex min-h-11 cursor-pointer items-center rounded-lg px-4 text-sm font-medium has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/60', value === r.id ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          <input type="radio" name="range" className="sr-only" checked={value === r.id} onChange={() => onChange(r.id)} />{r.label}
        </label>
      ))}
    </div>
  )
}

export function SeriesChart({ title, unit, model }: { title: string; unit: string; model: ChartModel | null }) {
  const f = (n: number) => `${n.toFixed(1)} ${unit}`
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10" aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {!model ? <p className="text-sm text-muted-foreground">No readings in this period yet.</p> : (
        <>
          <div className="flex gap-2">
            <div className="flex flex-col justify-between py-0.5 text-right font-mono text-xs text-muted-foreground" aria-hidden><span>{model.high.toFixed(1)}</span><span>{model.low.toFixed(1)}</span></div>
            <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="h-40 w-full flex-1 overflow-visible border-b border-l text-primary" role="img" aria-label={`${title}: from ${f(model.low)} to ${f(model.high)}, average ${f(model.avg)}`}>
              {model.paths.map((d) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}
            </svg>
          </div>
          <dl className="grid grid-cols-4 gap-2 text-sm">
            {([['Lowest', model.low], ['Average', model.avg], ['Highest', model.high], ['Latest', model.last]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-mono">{f(v)}</dd></div>
            ))}
          </dl>
        </>
      )}
    </section>
  )
}
