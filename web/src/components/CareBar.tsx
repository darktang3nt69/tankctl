/** Feed and maintenance buttons for one tank, and the countdown while one is running. */
import { onDays } from '@/lib/schedule'
import NumberFlow from '@number-flow/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Fish, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type CareKind } from '@/lib/api'
import { useSavedQuery } from '@/lib/saved-query'
import { cn } from '@/lib/utils'
import { Ring } from './widgets'

const list = (r: string[]) => r.join(' and ')

/** compact: the tank card on the overview, which has room for feeding only. */
export function CareBar({ id, disabled, compact }: { id: string; disabled: boolean; compact?: boolean }) {
  const qc = useQueryClient()
  const care = useSavedQuery(['care', id], () => api.care(id), 15_000)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const active = care.data?.active
  useEffect(() => { if (!active) return; setNow(Date.now() / 1000); const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t) }, [active?.until])      // eslint-disable-line react-hooks/exhaustive-deps
  const act = useMutation({
    mutationFn: (kind: CareKind | 'stop') => (kind === 'stop' ? api.stopCare(id) : api.startCare(id, kind)),
    onError: (e) => toast.error(e.message),
    onSettled: () => { for (const k of ['care', 'events']) void qc.invalidateQueries({ queryKey: [k, id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
  })
  if (care.isPending) return <div aria-busy="true" aria-label="Loading feeding and maintenance" className={cn('grid gap-3', !compact && 'sm:grid-cols-2')}>{(compact ? ['h-11'] : ['h-[4.375rem]', 'h-[4.375rem]']).map((h, i) => <div key={i} className={cn('animate-pulse rounded-2xl bg-muted', h)} />)}</div>
  if (!care.data) return null
  const { feed, maintenance } = care.data
  if (active && active.until > now) {
    const left = Math.max(0, Math.round(active.until - now))
    return (
      <div role="status" className={cn('enter flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-warning/10 ring-1 ring-warning/40', compact ? 'p-2.5' : 'p-4')}>
        {!compact && <Ring part={left / ((active.kind === 'feed' ? feed.minutes : maintenance.minutes) * 60)} />}
        <p className="min-w-0 flex-1 text-sm font-medium">{active.kind === 'feed' ? 'Feeding' : 'Maintenance'}: {[active.relays.length > 0 && `${list(active.relays)} off`, active.kind === 'maintenance' && 'feeding paused', active.fed === true && 'food dispensed'].filter(Boolean).join(', ')}{active.fed === false && <span className="text-destructive">, the feeder did not respond</span>}, {active.relays.length ? 'back' : 'ends'} in <span className="font-mono tabular-nums"><NumberFlow value={Math.floor(left / 60)} trend={-1} /><NumberFlow value={left % 60} trend={-1} prefix=":" format={{ minimumIntegerDigits: 2 }} /></span></p>
        <Button size={compact ? 'sm' : 'lg'} disabled={act.isPending} onClick={() => act.mutate('stop')}>{active.kind === 'feed' ? 'Done feeding' : 'Finish maintenance'}</Button>
      </div>
    )
  }
  const times = feed.times ?? []
  const auto = times.length > 0 && <p className="text-xs text-muted-foreground">Fed automatically at {new Intl.ListFormat('en-GB').format(times)}{onDays(feed.days)}</p>
  if (compact) return (
    <div className="flex flex-col gap-1">
      <Button size="lg" variant="secondary" className="w-full" loading={act.isPending} disabled={disabled || act.isPending} aria-label={`Feed now: ${list(feed.relays)} off ${feed.minutes} min`} onClick={() => act.mutate('feed')}><Fish aria-hidden />Feed now</Button>
      {auto}
    </div>
  )
  const tile = 'h-auto min-h-16 justify-start gap-3 rounded-2xl px-4 py-3 text-left whitespace-normal shadow-surface [&_svg]:size-5!'
  const two = (title: string, detail: string) => (
    <span className="flex flex-col leading-tight"><span className="text-base font-semibold">{title}</span><span className="text-sm font-normal opacity-85">{detail}</span></span>
  )
  return (
    <div className="flex flex-col gap-2">
    <div className="relative grid gap-3 sm:grid-cols-2">
      {act.variables === 'feed' && (act.isPending || act.isSuccess) && (
        <span key={act.submittedAt} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0 sm:w-1/2">
          {[8, 21, 33, 47, 58, 72, 86].map((left, i) => <span key={left} className="flake" style={{ left: `${left}%`, animationDelay: `${i * 0.09}s` }} />)}
        </span>
      )}
      <Button size="lg" className={tile} loading={act.isPending && act.variables === 'feed'} disabled={disabled || act.isPending} aria-label={`Feed: ${list(feed.relays)} off ${feed.minutes} min`} onClick={() => act.mutate('feed')}><Fish aria-hidden />{two('Feed', `${list(feed.relays)} off ${feed.minutes} min`)}</Button>
      <Button size="lg" variant="outline" className={tile} loading={act.isPending && act.variables === 'maintenance'} disabled={disabled || act.isPending} aria-label={`Start maintenance: ${list(maintenance.relays)} off ${maintenance.minutes} min`} onClick={() => act.mutate('maintenance')}><Wrench aria-hidden />{two('Start maintenance', `${list(maintenance.relays)} off ${maintenance.minutes} min`)}</Button>
    </div>
    {auto}
    </div>
  )
}
