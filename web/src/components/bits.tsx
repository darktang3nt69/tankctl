/** Small shared pieces: readings, stat tiles, header controls, skeletons. */
import { ChevronLeft, Droplets, Moon, Sun, Thermometer } from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { fade } from '@/lib/fade'
import { toUnit, unitLabel, type Prefs } from '@/lib/prefs'
import type { trend } from '@/lib/present'
import type { Sensor } from '@/lib/status'
import { cn } from '@/lib/utils'

export function Trend({ data, unit, className = 'ml-auto', label = 'Last 24 hours' }: { data: ReturnType<typeof trend>; unit: string; className?: string; label?: string }) {
  if (!data) return <span className={cn('flex h-16 items-end justify-end text-xs text-muted-foreground', className)}>No history yet</span>
  const range = data.low === data.high ? `Steady at ${data.low.toFixed(1)} ${unit}` : `${data.low.toFixed(1)} to ${data.high.toFixed(1)} ${unit}`
  return (
    <figure className={cn('flex w-32 flex-col items-end gap-1 sm:w-40', className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full text-chart" role="img" aria-label={`${label}: ${range}`}>
        <polyline points={data.points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="text-xs text-muted-foreground">{range}</figcaption>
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
  return <Button variant="ghost" size="icon" onClick={() => fade(() => setTheme(next))} aria-label={`Switch to ${next} theme`}><Icon key={next} className="turn-in size-5" aria-hidden /></Button>
}

const Block = ({ className }: { className: string }) => <div className={cn('rounded-2xl bg-muted', className)} />
const some = (n: number, className: string) => Array.from({ length: n }, (_, i) => <Block key={i} className={className} />)
const SHAPES = {
  overview: <><Block className="h-14 w-2/3" /><Block className="h-14" /><div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">{some(3, 'h-[32rem]')}</div></>,
  tank: <><Block className="h-44 sm:h-36" /><div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]"><div className="grid gap-4 sm:grid-cols-2"><Block className="h-56 sm:col-span-2" />{some(2, 'h-16')}{some(2, 'h-72')}</div><Block className="h-96" /></div></>,
  alerts: <><Block className="h-14 w-2/3" /><div className="grid items-start gap-6 xl:grid-cols-2"><Block className="h-24" /><Block className="h-[32rem]" /></div></>,
  settings: <><Block className="h-14 w-2/3" /><Block className="h-12" /><Block className="h-80 max-w-3xl" /></>,
  history: <><Block className="h-14 w-2/3" /><Block className="h-12" /><Block className="h-80" /></>,
  section: <div className="grid items-start gap-6 xl:grid-cols-2">{some(2, 'h-96')}</div>,
}
/** Placeholders the size of what is coming, so the page does not jump when it arrives. */
export const Loading = ({ as }: { as: keyof typeof SHAPES }) => <div aria-busy="true" aria-label="Loading" className="flex animate-pulse flex-col gap-6">{SHAPES[as]}</div>

export const BackLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="flex min-h-11 w-fit items-center gap-1 rounded-md text-sm text-muted-foreground outline-none press hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"><ChevronLeft className="size-4" aria-hidden />{children}</Link>
)
