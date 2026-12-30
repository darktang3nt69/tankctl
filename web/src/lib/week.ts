const label = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')

export type Week = { fed: number; on_s: Record<string, number>; offline_s: number }

const span = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`)

export const weekTiles = (w: Week): [string, string][] => [
  ['Fed', `${w.fed} ${w.fed === 1 ? 'time' : 'times'}`],
  ...Object.entries(w.on_s).map(([name, s]): [string, string] => [`${label(name)} on`, span(s)]),
  ['Offline', w.offline_s < 60 ? 'not at all' : span(w.offline_s)],
]

/** The seven local days up to today, with how often the feeder fed and how often it missed. */
export function feedDays(fed: { t: string }[], missed: { t: string }[], nowMs: number) {
  const now = new Date(nowMs)
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i)
    const on = (list: { t: string }[]) => list.filter((e) => new Date(e.t).toDateString() === date.toDateString()).length
    return { date, fed: on(fed), missed: on(missed) }
  })
}
