/** The last seven days of one feeder: fed, missed, or nothing given. */
import { useQuery } from '@tanstack/react-query'
import { Check, Minus, X } from 'lucide-react'
import { api } from '@/lib/api'
import { feedDays } from '@/lib/week'
import { cn } from '@/lib/utils'

export function FeedWeek({ id }: { id: string }) {
  // ponytail: the newest 100 of each; raise it if a feeder can drop food more than 14 times a day
  const fed = useQuery({ queryKey: ['events', id, 'fed'], queryFn: () => api.events(id, 'fed', 100) })
  const missed = useQuery({ queryKey: ['events', id, 'feed_missed'], queryFn: () => api.events(id, 'feed_missed', 100) })
  if (!fed.data || !missed.data) return null                               // never "not fed" while it is not known
  const days = feedDays(fed.data.events, missed.data.events, Date.now()), lost = days.reduce((n, d) => n + d.missed, 0)
  return (
    <section aria-labelledby="feedweek" className="rounded-2xl bg-card p-4 shadow-surface sm:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="feedweek" className="font-semibold">Feeder this week</h2>
        {lost > 0 && <p className="text-sm text-warning">{lost} {lost === 1 ? 'feeding' : 'feedings'} missed</p>}
      </div>
      <ol className="grid grid-cols-7 text-center text-xs text-muted-foreground">
        {days.map(({ date, fed, missed }, i) => {
          const today = i === 6, Icon = missed ? X : fed ? Check : Minus
          const what = [fed && (fed === 1 ? 'fed once' : `fed ${fed} times`), missed && `${missed} missed`].filter(Boolean).join(', ') || 'not fed'
          const name = `${date.toLocaleDateString('en-GB', { weekday: 'long' })} ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
          return (
            <li key={+date} aria-label={`${name}${today ? ', today' : ''}: ${what}`} title={what} className="flex flex-col items-center gap-1">
              <span>{date.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
              <span className={cn('grid size-8 place-items-center rounded-full font-mono text-base font-semibold text-foreground', today && 'bg-primary text-primary-foreground')}>{date.getDate()}</span>
              <Icon className={cn('size-4', missed ? 'text-warning' : fed ? 'text-primary' : 'opacity-50')} aria-hidden />
            </li>
          )
        })}
      </ol>
    </section>
  )
}
