import { Cpu } from 'lucide-react'
/** Firmware in one place: what each tank runs, the releases uploaded, and what happened to past updates. */
import { PageHeader } from '@/components/Water'
import { useQuery } from '@tanstack/react-query'
import { FirmwareCard } from '@/components/firmware'
import { api } from '@/lib/api'
import { describeEvent } from '@/lib/present'
import { cn } from '@/lib/utils'

export function Updates() {
  const history = useQuery({ queryKey: ['firmware', 'history'], queryFn: api.otaHistory, refetchInterval: 10_000 })
  const rows = history.data?.history ?? []
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader Icon={Cpu} title="Updates">Tank firmware: what is installed, what you have uploaded, and what changed when.</PageHeader>
      <FirmwareCard />
      <section aria-labelledby="ota-history">
        <h2 id="ota-history" className="mb-3 text-lg font-semibold">Update history</h2>
        {rows.length ? (
          <ol className="divide-y rounded-xl bg-card ring-1 ring-foreground/10">
            {rows.map((e) => {
              const d = describeEvent(e)
              return (
                <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3">
                  <p className={cn('text-sm font-medium', d.tone === 'critical' && 'text-destructive')}>{e.tank}: {d.title}{d.detail && <span className="font-mono text-muted-foreground"> {d.detail}</span>}</p>
                  <time className="font-mono text-xs text-muted-foreground" dateTime={e.t}>{new Date(e.t).toLocaleString()}</time>
                </li>
              )
            })}
          </ol>
        ) : <p className="text-sm text-muted-foreground">{history.isPending ? 'Loading…' : history.isError ? 'Could not load the history.' : 'No updates yet.'}</p>}
      </section>
    </div>
  )
}
