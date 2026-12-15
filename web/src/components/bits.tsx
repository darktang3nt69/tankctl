/** Small shared pieces: readings, stat tiles, header controls, skeletons. */
import { ChevronLeft, Droplets, Moon, Sun, Thermometer } from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { trend } from '@/lib/present'
import type { Sensor } from '@/lib/status'
import { cn } from '@/lib/utils'

export function Stat({ icon, label, value, unit, tone, children, className }: { icon: ReactNode; label: string; value: string; unit?: string; tone?: 'critical'; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10', className)}>
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground', tone === 'critical' && 'bg-destructive/10 text-destructive')}>{icon}</span>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="font-mono text-2xl font-semibold tabular-nums">{value}{unit && <span className="ml-1 text-sm font-normal text-muted-foreground">{unit}</span>}</p>
      </div>
      {children}
    </div>
  )
}

export function Trend({ data, unit }: { data: ReturnType<typeof trend>; unit: string }) {
  if (!data) return <span className="ml-auto text-xs text-muted-foreground">No history yet</span>
  const range = data.low === data.high ? `steady at ${data.low.toFixed(1)} ${unit}` : `${data.low.toFixed(1)} to ${data.high.toFixed(1)} ${unit}`
  return (
    <figure className="ml-auto flex w-32 flex-col items-end gap-1 sm:w-40">
      <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-8 w-full text-primary" role="img" aria-label={`Last 24 hours: ${range}`}>
        <polyline points={data.points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-xs text-muted-foreground">24 h: {range}</figcaption>
    </figure>
  )
}

const num = (s?: Sensor) => (s?.valid && s.value != null ? s.value.toFixed(1) : '—')
export const readings = (sensors?: Record<string, Sensor>) => [
  { key: 'temp', label: 'Water temperature', short: 'Temperature', value: num(sensors?.water_temp), unit: '°C', Icon: Thermometer },
  { key: 'tds', label: 'TDS', short: 'TDS', value: num(sensors?.tds), unit: 'ppm', Icon: Droplets },
]

export function LiveDot({ live }: { live: boolean }) {
  return (
    <span role="status" className={cn('flex items-center gap-2 text-sm', live ? 'text-muted-foreground' : 'text-warning')}>
      <span className={cn('size-2 rounded-full', live ? 'bg-primary motion-safe:animate-pulse' : 'bg-warning')} aria-hidden />
      {live ? 'Live' : 'Reconnecting…'}
    </span>
  )
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const next = resolvedTheme === 'light' ? 'dark' : 'light'
  const Icon = next === 'dark' ? Sun : Moon                            // icon shows the current theme, label says what a click does
  return <Button variant="ghost" size="icon" onClick={() => setTheme(next)} aria-label={`Switch to ${next} theme`}><Icon className="size-5" aria-hidden /></Button>
}

export const Loading = () => (
  <div aria-busy="true" aria-label="Loading" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    {[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl bg-muted" />)}
  </div>
)

export const BackLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="flex min-h-11 w-fit items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"><ChevronLeft className="size-4" aria-hidden />{children}</Link>
)
