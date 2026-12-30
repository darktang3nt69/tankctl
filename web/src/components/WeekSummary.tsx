/** The last seven days of one tank in a few numbers. */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { weekTiles } from '@/lib/week'

export function WeekSummary({ id }: { id: string }) {
  const week = useQuery({ queryKey: ['week', id], queryFn: () => api.week(id), refetchInterval: 300_000 })
  if (!week.data?.on_s) return null
  return (
    <section aria-labelledby="week" className="rounded-2xl bg-card p-4 shadow-surface">
      <h2 id="week" className="mb-3 font-semibold">Last 7 days</h2>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
        {weekTiles(week.data).map(([k, v]) => (
          <div key={k} className="rounded-xl bg-muted/60 px-3 py-2.5"><dt className="text-sm text-muted-foreground">{k}</dt><dd className="font-mono text-xl font-semibold">{v}</dd></div>
        ))}
      </dl>
    </section>
  )
}
