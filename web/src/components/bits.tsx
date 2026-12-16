/** Small shared pieces: readings, stat tiles, header controls, skeletons. */
import { ChevronLeft, Droplets, Moon, Sun, Thermometer } from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { toUnit, unitLabel, type Prefs } from '@/lib/prefs'
import type { trend } from '@/lib/present'
import type { Sensor } from '@/lib/status'
import { cn } from '@/lib/utils'

export function Trend({ data, unit, className = 'ml-auto' }: { data: ReturnType<typeof trend>; unit: string; className?: string }) {
  if (!data) return <span className={cn('text-xs text-muted-foreground', className)}>No history yet</span>
  const range = data.low === data.high ? `steady at ${data.low.toFixed(1)} ${unit}` : `${data.low.toFixed(1)} to ${data.high.toFixed(1)} ${unit}`
  return (
    <figure className={cn('flex w-32 flex-col items-end gap-1 sm:w-40', className)}>
      <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-8 w-full text-primary" role="img" aria-label={`Last 24 hours: ${range}`}>
        <polyline points={data.points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-xs text-muted-foreground">24 h: {range}</figcaption>
    </figure>
  )
}

const num = (s?: Sensor, conv = (n: number) => n) => (s?.valid && s.value != null ? conv(s.value).toFixed(1) : '—')
// a tank reports only the sensors it has; with no report at all (offline) assume both and show dashes
export const fitted = (sensors: Record<string, Sensor> | undefined, key: 'water_temp' | 'tds') => !sensors || key in sensors
export const readings = (sensors?: Record<string, Sensor>, unit: Prefs['unit'] = 'C') => [
  { key: 'temp', label: 'Water temperature', short: 'Temperature', value: num(sensors?.water_temp, (c) => toUnit(c, unit)), unit: unitLabel(unit), Icon: Thermometer },
  { key: 'tds', label: 'TDS', short: 'TDS', value: num(sensors?.tds), unit: 'ppm', Icon: Droplets },
].filter((r) => fitted(sensors, r.key === 'temp' ? 'water_temp' : 'tds'))

export function LiveDot({ live }: { live: boolean }) {
  return (
    <span role="status" className={cn('flex items-center gap-2 text-sm', live ? 'text-muted-foreground' : 'text-warning')}>
      <span className={cn('size-2 rounded-full', live ? 'bg-success motion-safe:animate-pulse' : 'bg-warning')} aria-hidden />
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

/** Placeholders shaped like a page: title row, one big panel, then a couple of tiles. */
export const Loading = () => (
  <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-6 *:animate-pulse">
    <div className="h-14 w-2/3 rounded-lg bg-muted" />
    <div className="h-44 rounded-2xl bg-muted" />
    <div className="grid gap-4 sm:grid-cols-2"><div className="h-28 rounded-2xl bg-muted" /><div className="h-28 rounded-2xl bg-muted" /></div>
  </div>
)

export const BackLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="flex min-h-11 w-fit items-center gap-1 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"><ChevronLeft className="size-4" aria-hidden />{children}</Link>
)
