/** Display preferences (temperature unit, clock style). Kept in this browser only; the hub always stores °C and 24 h. */
import { useSyncExternalStore } from 'react'

export type Prefs = { unit: 'C' | 'F'; clock: '24h' | '12h'; motion: 'full' | 'reduced' }
const KEY = 'tankctl-prefs', DEFAULT: Prefs = { unit: 'C', clock: '24h', motion: 'full' }

export function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { unit: p.unit === 'F' ? 'F' : 'C', clock: p.clock === '12h' ? '12h' : '24h', motion: p.motion === 'reduced' ? 'reduced' : 'full' }
  } catch { return DEFAULT }
}
// 'still' stops every animation, for people who want that without changing their whole device
const applyMotion = (p: Prefs) => globalThis.document?.documentElement.classList.toggle('calm', p.motion === 'reduced')
export const savePrefs = (p: Prefs) => { localStorage.setItem(KEY, JSON.stringify(p)); cache = p; applyMotion(p); listeners.forEach((l) => l()) }

export const toUnit = (c: number, u: Prefs['unit']) => (u === 'F' ? (c * 9) / 5 + 32 : c)
export const unitLabel = (u: Prefs['unit']) => (u === 'F' ? '°F' : '°C')

/** "21:00" -> "9:00 pm" in 12 hour mode. */
export function hhmm(s: string, clock: Prefs['clock']) {
  if (clock === '24h') return s
  const [h, m] = s.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

let cache = loadPrefs()
applyMotion(cache)
const listeners = new Set<() => void>()
export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const p = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => cache)
  return [p, (n) => savePrefs({ ...p, ...n })]
}
