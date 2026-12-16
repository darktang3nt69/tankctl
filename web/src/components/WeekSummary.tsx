/** The last seven days of one tank in a few numbers. */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { weekTiles } from '@/lib/week'

export function WeekSummary({ id }: { id: string }) {
  const week = useQuery({ queryKey: ['week', id], queryFn: () => api.week(id), refetchInterval: 300_000 })
  if (!week.data?.on_s) return null
  return (
    <section aria-labelledby="week">
      <h2 id="week" className="mb-3 text-lg font-semibold">Last 7 days</h2>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
        {weekTiles(week.data).map(([k, v]) => (
          <div key={k} className="rounded-2xl bg-card p-3 shadow-surface"><dt className="text-sm text-muted-foreground">{k}</dt><dd className="font-mono text-xl font-semibold">{v}</dd></div>
        ))}
      </dl>
    </section>
  )
}
