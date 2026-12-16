/** One action writes several events (feed: the switch-off, the relay, the feeder). Show it as one entry with the rest inside. */
type Row = { id: number; type: string; t: string; data: Record<string, any> }

const near = (a: Row, b: Row, s: number) => Math.abs(Date.parse(a.t) - Date.parse(b.t)) <= s * 1000

export function groupEvents<T extends Row>(rows: T[]): { event: T; more: T[] }[] {
  const used = new Set<number>(), extra = new Map<number, T[]>()
  const fold = (parent: T, test: (r: T) => boolean) => {
    const kids = rows.filter((r) => r.id !== parent.id && !used.has(r.id) && !extra.has(r.id) && test(r))
    if (!kids.length) return
    kids.forEach((k) => used.add(k.id)); extra.set(parent.id, kids)
  }
  for (const c of rows) if (c.type === 'care_started') fold(c, (r) => near(r, c, 10) && (r.type === 'fed' || (['relay_changed', 'override_started'].includes(r.type) && (c.data.relays ?? []).includes(r.data.relay))))
  for (const o of rows) if (!used.has(o.id) && (o.type === 'override_started' || o.type === 'override_ended')) fold(o, (r) => r.type === 'relay_changed' && r.data.relay === o.data.relay && near(r, o, 3))
  return rows.filter((r) => !used.has(r.id)).map((event) => ({ event, more: extra.get(event.id) ?? [] }))
}
