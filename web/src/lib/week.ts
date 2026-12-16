const label = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replaceAll('_', ' ')

export type Week = { fed: number; on_s: Record<string, number>; offline_s: number }

const span = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`)

export const weekTiles = (w: Week): [string, string][] => [
  ['Fed', `${w.fed} ${w.fed === 1 ? 'time' : 'times'}`],
  ...Object.entries(w.on_s).map(([name, s]): [string, string] => [`${label(name)} on`, span(s)]),
  ['Offline', w.offline_s < 60 ? 'not at all' : span(w.offline_s)],
]
