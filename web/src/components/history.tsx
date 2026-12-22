import { usePrefs } from '@/lib/prefs'
import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { RANGES, pickPoint, whenLabel, type ChartModel, type RangeId } from '@/lib/chart'
import { cn } from '@/lib/utils'
import { Pill } from './motion'

export function RangePicker({ value, onChange }: { value: RangeId | 'custom'; onChange: (r: RangeId | 'custom') => void }) {
  return (
    <div role="radiogroup" aria-label="Time range" className="grid grid-cols-3 gap-1 rounded-2xl bg-muted p-1 sm:flex sm:w-fit">
      {[...RANGES, { id: 'custom' as const, label: 'Custom' }].map((r) => (
        <label key={r.id} className={cn('press relative isolate flex min-h-11 cursor-pointer items-center justify-center rounded-lg px-4 text-sm font-medium has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/60', value === r.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {value === r.id && <Pill group="range" className="bg-background shadow-sm" />}<input type="radio" name="range" className="sr-only" checked={value === r.id} onChange={() => onChange(r.id)} />{r.label}
        </label>
      ))}
    </div>
  )
}

export function SeriesChart({ title, unit, model, secs = 86_400, limitLabels = [] }: { title: string; unit: string; model: ChartModel | null; secs?: number; limitLabels?: string[] }) {
  const [idx, setIdx] = useState<number | null>(null)
  const [{ clock }] = usePrefs()
  const f = (n: number) => `${n.toFixed(1)} ${unit}`
  const pts = model?.points ?? [], at = idx === null ? null : pts[idx]
  const key = (e: KeyboardEvent) => {
    const last = pts.length - 1
    const next: Record<string, number | null> = { ArrowRight: idx === null ? 0 : Math.min(last, idx + 1), ArrowLeft: idx === null ? last : Math.max(0, idx - 1), Home: 0, End: last, Escape: null }
    if (!(e.key in next)) return
    e.preventDefault(); setIdx(next[e.key])
  }
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (!r.width) return
    const p = pickPoint(pts, ((e.clientX - r.left) / r.width) * 300)
    setIdx(p ? pts.indexOf(p) : null)
  }
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/10" aria-label={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {!model ? <p className="text-sm text-muted-foreground">No readings in this period yet.</p> : (
        <>
          <p role="status" className="min-h-6 font-mono text-sm">{at ? <>{whenLabel(at.ts, secs, undefined, clock)} <span className="text-muted-foreground">·</span> <strong>{f(at.v)}</strong></> : <span className="font-sans text-muted-foreground">Point at the chart for exact values</span>}</p>
          <div role="group" tabIndex={0} aria-label={`${title} chart. Use the left and right arrow keys to read values.`} onKeyDown={key} onBlur={() => setIdx(null)}
            className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
            <div className="flex flex-col justify-between py-0.5 text-right font-mono text-xs text-muted-foreground" aria-hidden><span>{model.top.toFixed(1)}</span><span>{model.bottom.toFixed(1)}</span></div>
            <div className="relative">
              <svg key={secs} viewBox="0 0 300 100" preserveAspectRatio="none" className="draw h-40 w-full touch-pan-y overflow-visible border-b border-l text-chart" role="img" aria-label={`${title}: from ${f(model.low)} to ${f(model.high)}, average ${f(model.avg)}`}
                onPointerMove={point} onPointerDown={point} onPointerLeave={(e) => e.pointerType !== 'touch' && setIdx(null)}>
                {model.marks.map((x) => <line key={`m${x}`} x1={x} x2={x} y1={0} y2={100} className="stroke-destructive" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />)}
                {model.notes.map((x) => <line key={`n${x}`} x1={x} x2={x} y1={80} y2={100} className="stroke-success" strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
                {model.lines.map((l, i) => <line key={`l${i}`} x1={0} x2={300} y1={l.y} y2={l.y} className="stroke-warning" strokeWidth="1" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />)}
                <defs><linearGradient id={`fill-${title.replace(/\W/g, '')}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.35" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
                {model.paths.map((d) => { const n = d.match(/[\d.]+/g)!; return <path key={`a${d}`} d={`${d} L${n[n.length - 2]},100 L${n[0]},100 Z`} fill={`url(#fill-${title.replace(/\W/g, '')})`} stroke="none" /> })}
                {model.paths.map((d) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}
              </svg>
              {at && (
                <>
                  <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30" style={{ left: `${(at.x / 300) * 100}%` }} />
                  <span aria-hidden className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background" style={{ left: `${(at.x / 300) * 100}%`, top: `${at.y}%` }} />
                </>
              )}
            </div>
            <span aria-hidden />
            <div className="flex justify-between font-mono text-xs text-muted-foreground" aria-hidden>
              {[model.from, (model.from + model.to) / 2, model.to].map((t) => <span key={t} data-testid="tick">{whenLabel(t, secs, undefined, clock)}</span>)}
            </div>
          </div>
          {(model.lines.length > 0 || model.marks.length > 0 || model.notes.length > 0) && (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {model.lines.length > 0 && <span><span aria-hidden className="mr-1 inline-block w-4 border-t border-dashed border-warning align-middle" />{limitLabels.join(' · ')}</span>}
              {model.marks.length > 0 && <span><span aria-hidden className="mr-1 inline-block h-3 border-l border-dashed border-destructive align-middle" />{model.marks.length} alert{model.marks.length === 1 ? '' : 's'} started in this period</span>}
              {model.notes.length > 0 && <span><span aria-hidden className="mr-1 inline-block h-3 border-l-2 border-success align-middle" />{model.notes.length} note{model.notes.length === 1 ? '' : 's'}</span>}
            </p>
          )}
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
