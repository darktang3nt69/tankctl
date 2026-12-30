export type Limits = { min: number; max: number }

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
