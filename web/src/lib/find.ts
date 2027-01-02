import { connectivity, type TankView } from './status'

/** Tanks whose name, id or status ("offline") holds every typed word. Names that start with the text come first. */
export function findTanks(tanks: TankView[], text: string, now = Date.now() / 1000): TankView[] {
  const q = text.trim().toLowerCase(), words = q.split(/\s+/)
  const hits = tanks.filter((t) => { const all = `${t.name} ${t.id} ${connectivity(t, now).label}`.toLowerCase(); return words.every((w) => all.includes(w)) })
  const starts = (t: TankView) => (t.name.toLowerCase().startsWith(q) ? 0 : 1)
  return hits.sort((a, b) => starts(a) - starts(b))
}
