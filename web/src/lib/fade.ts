import { flushSync } from 'react-dom'

/** Crossfades the whole page while `change` runs (switching the theme), where the browser can and motion is wanted. */
export function fade(change: () => void) {
  const still = document.documentElement.classList.contains('calm') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (still || !document.startViewTransition) return change()
  document.startViewTransition(() => flushSync(change))
}
