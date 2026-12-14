import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Loading } from '@/components/bits'
import { ScheduleEditor } from '@/components/ScheduleEditor'
import { api, ApiError } from '@/lib/api'
import type { ConfigDoc } from '@/lib/edit'
import { useTanks } from '@/lib/live-provider'

export function Schedule() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const tanks = useTanks()
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.config(id) })
  const save = useMutation({
    mutationFn: (doc: ConfigDoc) => api.saveConfig(id, doc),
    onSuccess: (r) => { if (r.state === 'applied') toast.success('Saved. The device is using the new settings.'); else toast.info('Saved. Waiting for the device to apply it.') },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['config', id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
  })

  if (tanks.isPending || config.isPending) return <Loading />
  const t = tanks.data?.[id], intent = config.data?.intent
  const blocked = t?.status !== 'online' && t?.status !== 'degraded' ? 'The tank is offline, so changes cannot be saved.'
    : config.data?.drift === 'device_ahead' ? 'The device has newer settings. Resolve that on the tank page first.' : null
  const error = save.error as ApiError | null
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link to={`/tanks/${id}`} className="flex min-h-11 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" aria-hidden />{t?.name ?? 'Back'}</Link>
        <h1 className="font-mono text-2xl font-semibold">Schedule</h1>
        {intent && <p className="text-sm text-muted-foreground">Times are in the tank's own time zone ({intent.doc.device.tz}). Settings revision {intent.rev}.</p>}
      </div>
      {error && (
        <div role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <p>{error.message}</p>
          <ul>{error.errors?.map((e, i) => <li key={i}>{[e.pointer, e.message ?? e.code].filter(Boolean).join(': ')}</li>)}</ul>
        </div>
      )}
      {intent ? <ScheduleEditor doc={intent.doc} blocked={blocked} saving={save.isPending} onSave={(doc) => save.mutate(doc)} />
        : <p className="text-sm text-muted-foreground">{config.error ? `Could not load settings: ${config.error.message}` : 'This tank has no settings on the hub yet.'}</p>}
    </div>
  )
}
