/** For lists that can hold hundreds of tanks: an entry is only built while it is near the screen. Further away a light stand-in keeps its place,
 *  so it costs no requests, timers or drawing. Put the tank's name in the stand-in: the browser's own "find in page" then still finds it. */
import { startTransition, useEffect, useRef, useState, type ReactNode } from 'react'

const told = new WeakMap<Element, (near: boolean) => void>()
const AHEAD = { rootMargin: '500px 0px', scrollMargin: '500px 0px' }        // scrollMargin: the same inside a list that scrolls by itself
const watcher = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => startTransition(() => es.forEach((e) => told.get(e.target)?.(e.isIntersecting))), AHEAD)

type Props = { as?: 'li' | 'div'; height: number; first?: boolean; keep?: boolean; stand?: ReactNode; className?: string; label?: string; children: () => ReactNode }

/** height: a guess in px, used until the entry was built once. first: on screen right away, so build it at once. keep: once built it stays, for entries that hold a choice. */
export function Near({ as: Box = 'li', height, first, keep, stand, className, label, children }: Props) {
  const box = useRef<HTMLElement>(null), tall = useRef(height)
  const [near, setNear] = useState(!watcher || !!first)
  useEffect(() => {
    const el = box.current!
    if (!watcher) return
    told.set(el, (now) => {
      if (!now && (keep || el.contains(document.activeElement))) return         // never take away what has the focus
      if (!now && el.offsetHeight) tall.current = el.offsetHeight
      setNear(now)
    })
    watcher.observe(el)
    return () => watcher.unobserve(el)
  }, [keep])
  return <Box ref={box as never} aria-label={label} className={className} style={near ? undefined : { minHeight: tall.current }}>{near ? children() : stand}</Box>
}
