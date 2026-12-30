/** A tank's temperature as its main fact: the reading, a word for how it is doing, how it moved since yesterday, and the last day between the alert limits. */
import NumberFlow from '@number-flow/react'
import { Check, Clock, Flame, Snowflake, Thermometer } from 'lucide-react'
import type { Limits } from '@/lib/band'
import { chartModel } from '@/lib/chart'
import { toUnit, unitLabel, type Prefs } from '@/lib/prefs'
import type { Sample } from '@/lib/present'
import { cn } from '@/lib/utils'

const DAY = 86_400
const WORDS = {
  ok: ['Within range', Check, 'text-success', 'text-primary'], high: ['Too warm', Flame, 'text-destructive', 'text-destructive'], low: ['Too cold', Snowflake, 'text-warning', 'text-warning'],
  old: ['Last reading', Clock, 'text-muted-foreground', 'text-muted-foreground'], none: ['No reading', Thermometer, 'text-muted-foreground', 'text-muted-foreground'],
} as const

/** samples: the last 24 hours; left out while they load. stale: the reading is not from now, so it is not judged. */
export function TempCard({ value, limits, unit = 'C', samples, stale }: { value: number | null; limits: Limits | null; unit?: Prefs['unit']; samples?: Sample[]; stale?: boolean }) {
  const u = unitLabel(unit), one = (c: number) => toUnit(c, unit).toFixed(1), limit = (c: number) => Math.round(toUnit(c, unit) * 10) / 10
  const now = Date.now() / 1000
  const is = value == null ? 'none' : stale ? 'old' : !limits ? null : value < limits.min ? 'low' : value > limits.max ? 'high' : 'ok'
  const [word, Icon, tone, line] = is ? WORDS[is] : [null, null, '', 'text-primary'] as const
  const first = samples?.find((s) => s.water_temp != null)
  const change = value != null && !stale && first && now - first.ts > DAY - 3600 ? toUnit(value, unit) - toUnit(first.water_temp!, unit) : null
  const day = samples && chartModel(samples, 'water_temp', { from: now - DAY, to: now, step: 300, w: 300, h: 100, lines: limits ? [limits.min, limits.max] : [] })
  const end = day?.points.at(-1)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={cn('font-mono text-4xl font-semibold', stale && 'text-muted-foreground')}>{value == null ? '—' : <NumberFlow data-slot="number-flow" value={toUnit(value, unit)} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} />}</span>
        <span className="font-mono text-muted-foreground">{u}</span>
        {word && Icon && <span className={cn('ml-auto flex items-center gap-1.5 self-center text-sm font-medium', tone)}><Icon className="size-4" aria-hidden />{word}</span>}
        <p className="min-h-5 basis-full text-sm text-muted-foreground">{change != null && (Math.abs(change) < 0.05 ? 'Same as yesterday' : `${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(1)} since yesterday`)}</p>
      </div>
      {/* one height with, without and before the readings, so nothing below moves */}
      <div className="flex h-28 flex-col justify-end gap-3 text-xs text-muted-foreground">
        {day && end ? (
          <>
            <div className="relative mt-2 ml-9 flex-1">
              <svg viewBox="0 0 300 100" preserveAspectRatio="none" className={cn('absolute inset-0 size-full overflow-visible', line)} role="img"
                aria-label={`Last 24 hours: ${one(day.low)} to ${one(day.high)} ${u}.${limits ? ` The alert range is ${limit(limits.min)} to ${limit(limits.max)} ${u}.` : ''}`}>
                {day.lines.map((l) => <line key={l.v} x1={0} x2={300} y1={l.y} y2={l.y} className="stroke-warning/70" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />)}
                {day.paths.map((d) => { const n = d.match(/-?[\d.]+/g)!; return <path key={`a${d}`} d={`${d} L${n[n.length - 2]},108 L${n[0]},108 Z`} fill="currentColor" fillOpacity="0.12" /> })}
                {day.paths.map((d) => <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}
              </svg>
              <span aria-hidden className={cn('absolute size-2 -translate-1/2 rounded-full bg-current', line)} style={{ left: `${end.x / 3}%`, top: `${end.y}%` }} />
              {day.lines.map((l) => <span key={l.v} aria-hidden className="absolute -left-9 -translate-y-1/2 font-mono" style={{ top: `${l.y}%` }}>{limit(l.v)}°</span>)}
            </div>
            <p className="flex justify-between gap-2"><span>24 h ago</span><span>{`Low ${one(day.low)} · High ${one(day.high)}`}</span><span>Now</span></p>
          </>
        ) : samples && <p className="grid flex-1 place-items-center rounded-lg bg-muted/60 px-3 text-center">No readings in the last 24 hours yet.</p>}
      </div>
    </div>
  )
}
