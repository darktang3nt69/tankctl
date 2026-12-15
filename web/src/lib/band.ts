export type Limits = { min: number; max: number }

/** Where a reading sits on a bar that shows the safe range in its middle half (0 = left edge, 1 = right edge). */
export function bandAt(value: number, min: number | null | undefined, max: number | null | undefined) {
  if (min == null || max == null || min >= max) return null
  const pad = (max - min) / 2, lo = min - pad, span = max - min + 2 * pad
  const at = (v: number) => (v - lo) / span
  const r = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000
  return { status: value < min ? 'low' : value > max ? 'high' : 'ok', from: r(at(min)), to: r(at(max)), marker: r(at(value)) } as const
}

type RuleLike = { type: string; enabled: boolean; tank_id?: string | null; params: { min_c?: number | null; max_c?: number | null } }
const DEFAULT = { min_c: 20, max_c: 30 }   // the hub's built-in limits for the water temperature rule

/** The limits the temperature alert uses for this tank, or null when it is off or has no complete range. */
export function tempLimits(rules: RuleLike[], tankId: string): Limits | null {
  const mine = rules.filter((r) => r.type === 'temp_range' && (r.tank_id == null || r.tank_id === tankId))
  const rule = mine.find((r) => r.tank_id === tankId) ?? mine[0]
  if (!rule?.enabled) return null
  const { min_c, max_c } = { ...DEFAULT, ...rule.params }
  return min_c == null || max_c == null || min_c >= max_c ? null : { min: min_c, max: max_c }
}
