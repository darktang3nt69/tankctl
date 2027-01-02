import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Loading } from '@/components/bits'
import { CareSettings } from '@/components/CareSettings'
import { FirstSetup } from '@/components/FirstSetup'
import { ScheduleEditor } from '@/components/ScheduleEditor'
import { api, ApiError } from '@/lib/api'
import { posixTz, tzLabel, type ConfigDoc, type PinTest } from '@/lib/edit'
import { only, useTanks } from '@/lib/live-provider'

/** The board's own config, as one part of the tank's settings: its times, or its pins. */
export function Schedule({ part }: { part: 'schedule' | 'pins' | 'care' }) {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const tanks = useTanks(only(id))
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.config(id) })
  const care = useQuery({ queryKey: ['care', id], queryFn: () => api.care(id) })
  const save = useMutation({
    mutationFn: (doc: ConfigDoc) => api.saveConfig(id, doc),
    onSuccess: (r) => { if (r.state === 'applied') toast.success(part === 'pins' ? 'Pins saved' : 'Schedule saved', { description: `${tanks.data?.[id]?.name ?? 'The tank'} is using it now.` }); else toast.info(part === 'pins' ? 'Pins saved on the hub' : 'Schedule saved on the hub', { description: r.reason ?? 'The tank gets it as soon as it can take it.', duration: 10_000 }) },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['config', id] }); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
  })

  const test = useMutation({
    mutationFn: ({ name, to }: { name: string; to: 'on' | 'off' }) => api.override(id, name, to, 3),
    onSuccess: (_d, { name, to }) => toast.info(`${name} is ${to} for 3 seconds. Watch the tank.`),
    onError: (e) => toast.error(e.message),
  })
  const tryPin = useMutation({ mutationFn: (b: PinTest) => api.pinTest(id, b), onSuccess: () => toast.info('Testing now. Watch the tank.'), onError: (e) => toast.error(e.message) })
  if (tanks.isPending || config.isPending) return <Loading as="section" />
  const t = tanks.data?.[id], intent = config.data?.intent
  const blocked = t?.status !== 'online' && t?.status !== 'degraded' ? 'The tank is offline, so changes cannot be saved. Check its power and Wi-Fi.'
    : config.data?.drift === 'device_ahead' ? 'The tank is running different settings from the ones here. Choose which to keep on the tank page first.' : null
  const error = save.error as ApiError | null
  return (
    <div className="flex flex-col gap-4">
      {intent && part === 'schedule' && <p className="text-sm text-muted-foreground">Times are in the tank’s time zone, {tzLabel(intent.doc.device.tz)}.</p>}
      {intent && part === 'pins' && <p role="note" className="rounded-lg bg-warning/15 p-3 text-sm text-warning">Power the tank off before moving a wire, and use Test to check each one afterwards.</p>}
      {error && (
        <div role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <p>{error.message}</p>
          <ul>{error.errors?.map((e, i) => <li key={i}>{[e.pointer, e.message ?? e.code].filter(Boolean).join(': ')}</li>)}</ul>
        </div>
      )}
      {part === 'care' ? null : intent ? <ScheduleEditor part={part} doc={intent.doc} blocked={blocked} saving={save.isPending} onSave={(doc) => save.mutate(doc)} relays={t?.state?.relays} onTest={(name, to) => test.mutate({ name, to })} testing={test.isPending ? test.variables.name : undefined} onTry={(b) => tryPin.mutate(b)} trying={tryPin.isPending ? tryPin.variables.gpio : undefined} />
        : !config.error && !blocked && !config.data?.device_rev ? <FirstSetup id={id} tz={posixTz(new Date().getTimezoneOffset())} saving={save.isPending} onSave={(doc) => save.mutate(doc)} onTry={(b) => tryPin.mutate(b)} trying={tryPin.isPending ? tryPin.variables.gpio : undefined} />
        : <p className="text-sm text-muted-foreground">{config.error ? `Could not load settings: ${config.error.message}` : blocked ?? 'This tank has no settings on the hub yet. Check the tank page.'}</p>}
      {part === 'care' && care.data && <CareSettings id={id} care={care.data} relays={Object.keys(t?.state?.relays ?? {})} feeder={!!config.data?.intent?.doc.feeder} />}
    </div>
  )
}
