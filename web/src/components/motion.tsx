/** Moving parts, by the Motion library. Its engine is fetched after the first page is up (lib/motion-features.ts); until then, or without it, everything here is simply in its final place.
 *  Never show a tank's state with these: the switch and the badges are plain CSS, so they are right even when that file cannot be fetched. */
import { AnimatePresence, LazyMotion, MotionConfig, useReducedMotion, type FeatureBundle } from 'motion/react'
import * as m from 'motion/react-m'
import { useId, type ReactNode } from 'react'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

const engine = () => import('@/lib/motion-features').then((f) => f.default, () => ({}) as FeatureBundle)

export function Motion({ children }: { children: ReactNode }) {
  const [{ motion }] = usePrefs(), device = useReducedMotion(), still = device || motion === 'reduced'
  return (
    <LazyMotion features={engine} strict>
      <MotionConfig reducedMotion={still ? 'always' : 'never'} transition={still ? { duration: 0 } : { type: 'spring', duration: 0.35, bounce: 0.12 }}>{children}</MotionConfig>
    </LazyMotion>
  )
}

/** The highlight behind the chosen one of a few; it slides over when the choice changes. The parent needs `relative isolate`. */
export function Pill({ group, className }: { group: string; className?: string }) {
  // an id of its own per place: Motion then moves it between choices, but not when something above it merely changes height
  return <m.span layoutId={group} layoutDependency={useId()} aria-hidden className={cn('absolute inset-0 -z-10 rounded-lg', className)} />
}

/** Opens and closes by height, so what is below moves instead of jumping. gap: the parent's gap in px, folded away too. */
export function Reveal({ show, gap = 0, className, children }: { show: boolean; gap?: number; className?: string; children: ReactNode }) {
  return <AnimatePresence initial={false}>{show && <Folding key="it" gap={gap} className={className}>{children}</Folding>}</AnimatePresence>
}

/** One entry of a list inside AnimatePresence. */
export function Folding({ gap = 0, as = 'div', className, children }: { gap?: number; as?: 'div' | 'li'; className?: string; children: ReactNode }) {
  const Box = as === 'li' ? m.li : m.div, shut = { height: 0, opacity: 0, marginBottom: -gap, overflow: 'hidden' }
  return <Box initial={shut} animate={{ height: 'auto', opacity: 1, marginBottom: 0, transitionEnd: { overflow: 'visible' } }} exit={shut} className={className}>{children}</Box>
}
