/** Feed and maintenance buttons for one tank, and the countdown while one is running. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fish, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { api, type CareKind } from '@/lib/api'
import { Ring } from './widgets'

const list = (r: string[]) => r.join(' and ')

export function CareBar({ id, disabled }: { id: string; disabled: boolean }) {
  const qc = useQueryClient()
  const care = useQuery({ queryKey: ['care', id], queryFn: () => api.care(id), refetchInterval: 15_000 })
  const [now, setNow] = useState(() => Date.now() / 1000)
  const active = care.data?.active
  useEffect(() => { if (!active) return; setNow(Date.now() / 1000); const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t) }, [active?.until])      // eslint-disable-line react-hooks/exhaustive-deps
  const act = useMutation({
    mutationFn: (kind: CareKind | 'stop') => (kind === 'stop' ? api.stopCare(id) : api.startCare(id, kind)),
    onError: (e) => toast.error(e.message),
    onSettled: () => { for (const k of ['care', 'events']) void qc.invalidateQueries({ queryKey: [k, id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
  })
  if (!care.data) return null
  const { feed, maintenance } = care.data
  if (active && active.until > now) {
    const left = Math.max(0, Math.round(active.until - now))
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-warning/10 p-4 ring-1 ring-warning/40">
        <Ring part={left / ((active.kind === 'feed' ? feed.minutes : maintenance.minutes) * 60)} />
        <p className="min-w-0 flex-1 text-sm font-medium">{active.kind === 'feed' ? 'Feeding' : 'Maintenance'}: {list(active.relays)} off{active.kind === 'maintenance' && ', feeding paused'}{active.fed === true && ', food dispensed'}{active.fed === false && <span className="text-destructive">, the feeder did not respond</span>}, back in <span className="font-mono tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span></p>
        <Button size="lg" disabled={act.isPending} onClick={() => act.mutate('stop')}>{active.kind === 'feed' ? 'Done feeding' : 'Finish maintenance'}</Button>
      </div>
    )
  }
  const tile = 'sheen h-auto min-h-16 justify-start gap-3 rounded-xl px-4 py-3 text-left whitespace-normal shadow-surface [&_svg]:size-5!'
  const two = (title: string, detail: string) => (
    <span className="flex flex-col leading-tight"><span className="text-base font-semibold">{title}</span><span className="text-sm font-normal opacity-85">{detail}</span></span>
  )
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Button size="lg" className={tile} disabled={disabled || act.isPending} aria-label={`Feed: ${list(feed.relays)} off ${feed.minutes} min`} onClick={() => act.mutate('feed')}><Fish aria-hidden />{two('Feed', `${list(feed.relays)} off ${feed.minutes} min`)}</Button>
      <Button size="lg" variant="outline" className={tile} disabled={disabled || act.isPending} aria-label={`Start maintenance: ${list(maintenance.relays)} off ${maintenance.minutes} min`} onClick={() => act.mutate('maintenance')}><Wrench aria-hidden />{two('Start maintenance', `${list(maintenance.relays)} off ${maintenance.minutes} min`)}</Button>
    </div>
  )
}
