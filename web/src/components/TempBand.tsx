import NumberFlow from '@number-flow/react'
import { Check, Snowflake, Thermometer, Flame } from 'lucide-react'
import { bandAt, type Limits } from '@/lib/band'
import { toUnit, unitLabel, type Prefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

const WORDS = { ok: ['Within range', Check, 'text-success'], high: ['Too warm', Flame, 'text-destructive'], low: ['Too cold', Snowflake, 'text-warning'] } as const

/** The tank's temperature as the page's main fact: the reading, a word for how it is doing, and where it sits between the alert limits. */
export function TempBand({ value, limits, unit = 'C' }: { value: number | null; limits: Limits | null; unit?: Prefs['unit'] }) {
  const u = unitLabel(unit), show = (c: number) => Math.round(toUnit(c, unit) * 10) / 10
  const band = value != null && limits ? bandAt(value, limits.min, limits.max) : null
  const [word, Icon, tone] = band ? WORDS[band.status] : value == null ? ['No reading', Thermometer, 'text-muted-foreground'] as const : [null, null, ''] as const
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <span className="font-mono text-5xl font-semibold tabular-nums sm:text-6xl">{value == null ? '—' : <NumberFlow data-slot="number-flow" value={toUnit(value, unit)} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} />}</span>
        <span className="font-mono text-xl text-muted-foreground">{u}</span>
        {word && Icon && <span className={cn('ml-auto flex items-center gap-1.5 self-center text-base font-medium', tone)}><Icon className="size-5" aria-hidden />{word}</span>}
      </div>
      {band && limits && (
        <div className="flex flex-col gap-1">
          <div role="img" aria-label={`${toUnit(value!, unit).toFixed(1)} ${u}. The alert range is ${show(limits.min)} to ${show(limits.max)} ${u}.`} className="relative h-3 rounded-full bg-muted">
            <span className="absolute inset-y-0 rounded-full bg-success/30 ring-1 ring-success/60" style={{ left: `${band.from * 100}%`, width: `${(band.to - band.from) * 100}%` }} />
            <span className={cn('absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background', band.status === 'ok' ? 'bg-foreground' : band.status === 'high' ? 'bg-destructive' : 'bg-warning')} style={{ left: `${band.marker * 100}%` }} />
          </div>
          <div className="relative h-5 font-mono text-xs text-muted-foreground" aria-hidden>
            <span className="absolute -translate-x-1/2" style={{ left: `${band.from * 100}%` }}>{show(limits.min)} {u}</span>
            <span className="absolute -translate-x-1/2" style={{ left: `${band.to * 100}%` }}>{show(limits.max)} {u}</span>
          </div>
        </div>
      )}
    </div>
  )
}
