import type { Waves } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { relayKind } from '@/lib/present'
import type { Relay } from '@/lib/status'
import { cn } from '@/lib/utils'

const WAVE = 'M0 30 Q75 8 150 30 T300 30 T450 30 T600 30 T750 30 T900 30 T1050 30 T1200 30 V60 H0 Z'     // repeats every 300, so sliding half is seamless
const BUBBLES = [[12, 10, 0], [27, 6, 1.8], [44, 13, 3.1], [63, 8, 0.9], [78, 11, 2.4], [90, 6, 4]] as const   // left %, size px, delay s

/** A header that looks like the tank: rays while the light is on, faster water and bubbles while the pump runs. Decoration only; every state is also written out. */
export function Water({ relays, still, className, children }: { relays?: Record<string, Pick<Relay, 'on'>>; still?: boolean; className?: string; children?: ReactNode }) {
  const running = (kind: string) => !still && Object.entries(relays ?? {}).some(([n, r]) => r.on && relayKind(n) === kind)
  const lit = running('light'), pumping = running('pump')
  return (
    <div data-lit={lit} data-pumping={pumping} data-still={!!still} className={cn('water relative isolate overflow-hidden text-white', className)}>
      <div className="water-rays" aria-hidden />
      {pumping && BUBBLES.map(([left, size, delay]) => <span key={left} aria-hidden className="water-bubble" style={{ left: `${left}%`, width: size, height: size, animationDelay: `${delay}s` } as CSSProperties} />)}
      {['water-wave-back', 'water-wave-front'].map((c) => (
        <svg key={c} aria-hidden className={cn('water-wave', c)} viewBox="0 0 1200 60" preserveAspectRatio="none"><path d={WAVE} fill="currentColor" /></svg>
      ))}
      {children}
    </div>
  )
}

/** The top of every page: a strip of calm water with the page's name. */
export function PageHeader({ Icon, title, children, actions }: { Icon: typeof Waves; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <Water className="rounded-2xl p-5 pb-9 shadow-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/12 ring-1 ring-white/20"><Icon className="size-6" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {children && <p className="text-sm text-sky-100/80">{children}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 text-foreground *:bg-card! *:shadow-md">{actions}</div>}
      </div>
    </Water>
  )
}
