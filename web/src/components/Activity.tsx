import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, History as HistoryIcon, NotebookPen, Trash2, XOctagon } from 'lucide-react'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { AddNote } from '@/components/AddNote'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { groupEvents } from '@/lib/group'
import { eventIcon } from '@/lib/event-icons'
import { usePrefs } from '@/lib/prefs'
import { describeEvent } from '@/lib/present'
import { dayLabel } from '@/lib/status'
import { cn } from '@/lib/utils'

const TONE = { normal: 'bg-primary/12 text-primary', warning: 'bg-warning/15 text-warning', critical: 'bg-destructive/15 text-destructive' }

export function Activity({ id }: { id: string }) {
  const events = useQuery({ queryKey: ['events', id], queryFn: () => api.events(id) })
  const [prefs] = usePrefs()
  const qc = useQueryClient()
  const [noting, setNoting] = useState(false)
  const drop = useMutation({ mutationFn: (note: number) => api.delNote(id, note), onSettled: () => void qc.invalidateQueries({ queryKey: ['events', id] }), onError: (e) => toast.error(e.message) })
  return (
    <section aria-labelledby="activity">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 id="activity" className="flex items-center gap-2 text-lg font-semibold"><HistoryIcon className="size-5 text-muted-foreground" aria-hidden />Activity</h2><Button variant="outline" onClick={() => setNoting(true)}><NotebookPen aria-hidden />Add note</Button></div>
      <AddNote tankId={id} open={noting} onClose={() => setNoting(false)} />
      {events.data?.events.length ? (
        <div tabIndex={0} role="region" aria-label="Activity list" className="sm:max-h-[32rem] xl:max-h-[46rem] sm:overflow-y-auto sm:overscroll-contain rounded-2xl bg-card shadow-surface ring-1 ring-foreground/10 outline-none [scrollbar-width:thin] focus-visible:ring-3 focus-visible:ring-ring/60">
        <ol>
          {groupEvents(events.data.events).map(({ event: e, more }, i, all) => {
            const d = describeEvent(e), Icon = d.tone === 'critical' ? XOctagon : eventIcon(e.type, e.data), day = dayLabel(e.t, Date.now()), head = i === 0 || day !== dayLabel(all[i - 1].event.t, Date.now())
            return (
              <Fragment key={e.id}>
              {head && <li className="sticky top-0 z-10 bg-muted px-4 py-1.5 text-xs font-medium text-muted-foreground">{day}</li>}
              <li className="relative flex items-start gap-3 px-4 py-3 before:absolute before:top-11 before:-bottom-1 before:left-8 before:w-px before:bg-border last:before:hidden">
                <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', TONE[d.tone])}><Icon className="size-4" aria-hidden /></span>
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{d.title}</p>{d.detail && <p className="text-sm text-muted-foreground">{d.detail}</p>}
                  {more.length > 0 && (
                    <details className="group mt-1 text-sm text-muted-foreground">
                      <summary className="flex w-fit items-center gap-1 rounded-md py-1 text-primary"><ChevronRight className="size-4 transition-[rotate] duration-200 ease-out group-open:rotate-90" aria-hidden />{more.length} related</summary>
                      <ul className="flex flex-col gap-1 border-l pl-3">{more.map((m) => <li key={m.id}>{describeEvent(m).title}</li>)}</ul>
                    </details>
                  )}
                </div>
                <time className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground" dateTime={e.t}>{new Date(e.t).toLocaleTimeString([], { hour: prefs.clock === '12h' ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: prefs.clock === '12h' ? 'h12' : 'h23' }).toLowerCase()}</time>
                {e.type === 'note' && <Button variant="destructive" size="icon" className="-my-2" aria-label={`Delete note: ${d.title}`} disabled={drop.isPending} onClick={() => drop.mutate(e.id)}><Trash2 className="size-4" aria-hidden /></Button>}
              </li>
              </Fragment>
            )
          })}
        </ol>
        </div>
      ) : <p className="text-sm text-muted-foreground">{events.isPending ? 'Loading…' : events.isError ? 'Could not load the activity.' : 'Nothing has happened yet.'}</p>}
    </section>
  )
}
