/** What feed and maintenance switch off, for how long, and when to be reminded about maintenance. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { say } from '@/components/notice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, type Care, type CareKind } from '@/lib/api'
import { cn } from '@/lib/utils'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']                    // bit0 = Monday, as in light schedules
const WINDOWS = [['feed', 'Feeding', 60], ['maintenance', 'Maintenance', 240]] as const

export function CareSettings({ id, care, relays, feeder }: { id: string; care: Care; relays: string[]; feeder?: boolean }) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Pick<Care, 'feed' | 'maintenance'>>({ feed: care.feed, maintenance: care.maintenance })
  const [dirty, setDirty] = useState(false)
  const change = (kind: CareKind, patch: object) => { setDraft((d) => ({ ...d, [kind]: { ...d[kind], ...patch } })); setDirty(true) }
  const sched = draft.maintenance.schedule
  const save = useMutation({
    mutationFn: () => api.saveCare(id, { feed: { ...draft.feed, ...(draft.feed.times && { utc_offset_min: -new Date().getTimezoneOffset() }) }, maintenance: { ...draft.maintenance, schedule: sched && { ...sched, utc_offset_min: -new Date().getTimezoneOffset() } } }),
    onSuccess: () => { setDirty(false); say(['Feeding and maintenance saved', WINDOWS.map(([k, title]) => `${title}: ${draft[k].relays.join(' and ')} off for ${draft[k].minutes} min.`).join(' ')]); void qc.invalidateQueries({ queryKey: ['care', id] }) },
    onError: (e) => toast.error(e.message),
  })
  const times = draft.feed.times ?? []
  const feedDays = draft.feed.days ?? 127
  const bad = times.includes('') || (times.length > 0 && !feedDays) || WINDOWS.some(([k, , max]) => !draft[k].relays.length || !(draft[k].minutes >= 1 && draft[k].minutes <= max)) || (!!sched && (!sched.days || !sched.time))
  const submit = (e: FormEvent) => { e.preventDefault(); if (!bad && !save.isPending) save.mutate() }
  const check = 'flex min-h-11 cursor-pointer items-center gap-2 text-sm'
  const dayPicker = (label: string, days: number, onChange: (days: number) => void) => (
    <div role="group" aria-label={label} className="grid max-w-md grid-cols-7 gap-1">
      {DAYS.map((d, i) => {
        const on = !!(days >> i & 1)
        return <button type="button" key={d} aria-pressed={on} onClick={() => onChange(days ^ (1 << i))} className={cn('min-h-11 rounded-lg text-sm font-medium', on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{d}</button>
      })}
    </div>
  )
  return (
    <form onSubmit={submit} className="grid gap-4 lg:grid-cols-2">
      {WINDOWS.map(([kind, title, max]) => (
        <fieldset key={kind} className="flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <legend className="float-left text-lg font-semibold">{title}</legend>
          <div className="clear-left flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="text-sm text-muted-foreground">Switch off</span>
            {[...new Set([...relays, ...draft[kind].relays])].map((r) => (
              <label key={r} className={check}><input type="checkbox" className="size-4 accent-primary" checked={draft[kind].relays.includes(r)}
                onChange={(e) => change(kind, { relays: e.target.checked ? [...draft[kind].relays, r] : draft[kind].relays.filter((x) => x !== r) })} />{r}</label>
            ))}
          </div>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">{title}: minutes (up to {max})
            <Input type="number" min={1} max={max} className="h-11 w-32 font-mono text-foreground" value={draft[kind].minutes || ''} onChange={(e) => change(kind, { minutes: Math.trunc(Number(e.target.value)) })} />
          </label>
          {kind === 'feed' && feeder && (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">Feed automatically</p>
              {times.length > 0 && dayPicker('Feeding days', feedDays, (days) => change('feed', { days }))}
              {times.map((v, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input type="time" aria-label={`Feeding time ${i + 1}`} className="h-11 w-36 font-mono" value={v} onChange={(e) => change('feed', { times: times.map((x, j) => (j === i ? e.target.value : x)) })} />
                  <Button type="button" variant="destructive" size="lg" aria-label={`Remove feeding time ${i + 1}`} onClick={() => change('feed', { times: times.filter((_, j) => j !== i) })}>Remove</Button>
                </div>
              ))}
              {times.length < 6 && <Button type="button" variant="outline" className="w-fit" onClick={() => change('feed', { times: [...times, ''] })}>Add a feeding time</Button>}
              <p className="text-sm text-muted-foreground">Works like pressing Feed. The hub has to be running and able to reach the tank; a time more than 10 minutes late is skipped, and you get a message.</p>
            </div>
          )}
          {kind === 'maintenance' && (
            <>
              <label className={check}><input type="checkbox" className="size-4 accent-primary" checked={!!sched}
                onChange={(e) => change(kind, { schedule: e.target.checked ? { days: 64, time: '10:00', every_weeks: 1, utc_offset_min: 0 } : null })} />Remind me on a schedule</label>
              {sched && (
                <>
                  {dayPicker('Days', sched.days, (days) => change(kind, { schedule: { ...sched, days } }))}
                  <div className="flex flex-wrap gap-3">
                    <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Remind at
                      <Input type="time" className="h-11 w-36 font-mono text-foreground" value={sched.time} onChange={(e) => change(kind, { schedule: { ...sched, time: e.target.value } })} />
                    </label>
                    <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Every (weeks)
                      <Input type="number" min={1} max={12} className="h-11 w-28 font-mono text-foreground" value={sched.every_weeks || ''} onChange={(e) => change(kind, { schedule: { ...sched, every_weeks: Math.trunc(Number(e.target.value)) } })} />
                    </label>
                  </div>
                  <p className="text-sm text-muted-foreground">Sends a message to your notification targets. Nothing switches off until you press Start maintenance.</p>
                </>
              )}
            </>
          )}
        </fieldset>
      ))}
      <Button type="submit" size="lg" className="w-fit lg:col-span-2" loading={save.isPending} disabled={!dirty || bad}>Save feed and maintenance</Button>
    </form>
  )
}
