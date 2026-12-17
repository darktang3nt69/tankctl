/** Small glanceable pieces for the tank page: a 24 h dial per relay, fact tiles and a countdown ring. */
import { Fish, Timer, Wifi } from 'lucide-react'
import { daySegments } from '@/lib/edit'
import { uptimeText } from '@/lib/settings'
import type { Window } from '@/lib/schedule'

const R = 42, C = 2 * Math.PI * R
const arc = (from: number, to: number) => ({ strokeDasharray: `${(to - from) * C} ${C}`, strokeDashoffset: -from * C })   // fractions of a turn, from the top
const hm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** A 24 hour dial: midnight at the top, clockwise; blue is when the schedule has it on, the dot is now. */
export function DayDial({ windows, always, dow, sod }: { windows: Window[] | null; always: 'on' | 'off'; dow: number; sod: number }) {
  const segs: [number, number][] = windows?.length ? daySegments(windows, dow) : always === 'on' ? [[0, 1440]] : []
  const label = !windows?.length ? `Always ${always}` : segs.length ? `Today on ${segs.map(([a, b]) => `${hm(a)} to ${hm(b)}`).join(', ')}` : 'Off all day today'
  const a = (sod / 86400) * 2 * Math.PI
  return (
    <svg role="img" aria-label={label} viewBox="0 0 100 100" className="size-28 shrink-0">
      <title>{label}</title>
      <g transform="rotate(-90 50 50)" fill="none" strokeWidth="6">
        <circle cx="50" cy="50" r={R} className="stroke-foreground/12" />
        {segs.map(([from, to]) => <circle key={from} cx="50" cy="50" r={R} className="stroke-primary" style={arc(from / 1440, to / 1440)} />)}
      </g>
      <circle cx={50 + R * Math.sin(a)} cy={50 - R * Math.cos(a)} r="4.5" className="fill-foreground stroke-card" strokeWidth="2" />
      {[['0', 50, 19], ['6', 81, 50], ['12', 50, 81], ['18', 19, 50]].map(([hour, x, y]) => <text key={hour} x={x} y={y} textAnchor="middle" dominantBaseline="central" className="fill-muted-foreground font-mono text-[9px]">{hour}</text>)}
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central" className="fill-foreground font-mono text-[14px] font-semibold">{hm(Math.floor(sod / 60))}</text>
    </svg>
  )
}

const signal = (dbm: number) => (dbm >= -60 ? 'Good' : dbm >= -75 ? 'Fair' : 'Weak')

export function StatTiles({ rssi, uptime, lastFed }: { rssi?: number; uptime?: number; lastFed: string | null }) {
  const tiles = [
    { Icon: Fish, label: 'Last fed', value: lastFed, sub: null },
    { Icon: Wifi, label: 'Wi-Fi signal', value: rssi == null ? null : signal(rssi), sub: rssi == null ? null : `${rssi} dBm` },
    { Icon: Timer, label: 'Running for', value: uptime == null ? null : uptimeText(uptime), sub: null },
  ].filter((t) => t.value != null)
  if (!tiles.length) return null
  return (
    <dl className="enter-list grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
      {tiles.map(({ Icon, label, value, sub }) => (
        <div key={label} className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/10 transition hover:ring-primary/50">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/12 text-primary"><Icon className="size-5" aria-hidden /></span>
          <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-base font-semibold">{value}{sub && <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">{sub}</span>}</dd></div>
        </div>
      ))}
    </dl>
  )
}

/** How much of a timed window is left. */
export function Ring({ part }: { part: number }) {
  return (
    <svg aria-hidden viewBox="0 0 100 100" className="size-12 shrink-0 -rotate-90" fill="none" strokeWidth="11">
      <circle cx="50" cy="50" r={R} className="stroke-muted" />
      <circle cx="50" cy="50" r={R} className="stroke-warning transition-[stroke-dasharray] duration-1000 ease-linear" strokeLinecap="round" style={arc(0, Math.min(1, Math.max(0, part)))} />
    </svg>
  )
}
