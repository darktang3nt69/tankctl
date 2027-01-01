/** What a water test measures. The hub holds the same names and upper limits. */
export const WATER = { ph: { label: 'pH', unit: '', max: 14 }, ammonia: { label: 'Ammonia', unit: 'ppm', max: 100 }, nitrite: { label: 'Nitrite', unit: 'ppm', max: 100 }, nitrate: { label: 'Nitrate', unit: 'ppm', max: 1000 } } as const
export type Measure = keyof typeof WATER
export const MEASURES = Object.keys(WATER) as Measure[]
export const reading = (m: Measure, v: number) => `${WATER[m].label} ${v}${WATER[m].unit ? ` ${WATER[m].unit}` : ''}`
