/** Upload a signed firmware image and install it on a tank, one tank at a time. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Confirm } from '@/components/settings'
import { Button } from '@/components/ui/button'
import { FileInput } from '@/components/FileInput'
import { Input } from '@/components/ui/input'
import { api, type Firmware } from '@/lib/api'
import { Near } from '@/components/Near'
import { useTanks } from '@/lib/live-provider'
import type { TankView } from '@/lib/status'

function TankUpdate({ tank, images }: { tank: TankView; images: Firmware[] }) {
  const [picked, setPicked] = useState(''), [confirm, setConfirm] = useState(false)
  const version = picked || images[0]?.version || '', current = tank.state?.fw
  const qc = useQueryClient()
  const sent = useQuery({ queryKey: ['firmware', 'status'], queryFn: api.otaStatus, refetchInterval: 3000 }).data?.tanks[tank.id]
  const busy = sent?.state === 'acknowledged'
  const progress = useQuery({ queryKey: ['ota', tank.id], queryFn: () => api.otaProgress(tank.id), enabled: busy, refetchInterval: 2000, retry: false })
  const start = useMutation({
    mutationFn: () => api.startOta(tank.id, version),
    onError: (e) => toast.error(e.message),
    onSettled: () => { setConfirm(false); void qc.invalidateQueries({ queryKey: ['firmware'] }) },
  })
  const p = progress.data
  const step = p?.total ? `downloading ${Math.round((p.bytes / p.total) * 100)}%` : progress.isError ? 'restarting' : 'waiting for the tank'
  const state = !sent ? null : {
    sending: `Sending ${sent.version}…`,
    acknowledged: `${sent.version} acknowledged, ${step}`,
    installed: `${sent.version} installed and confirmed`,
    refused: `${sent.version} refused: ${sent.detail}`,
    no_answer: `${sent.version} sent, but no acknowledgement`,
    rolled_back: `${sent.version} failed its check, the tank went back`,
    timed_out: `${sent.version} was not confirmed within 15 minutes`,
  }[sent.state]
  const failed = !!sent && ['refused', 'no_answer', 'rolled_back', 'timed_out'].includes(sent.state)
  const num = (v: string) => v.split(/[-+]/)[0].split('.').map(Number)
  const back = !!current && version !== current && (() => { const a = num(version), b = num(current); const i = a.findIndex((n, k) => n !== b[k]); return i < 0 || a[i] < b[i] })()
  const verb = back ? 'Roll back' : 'Update'
  const reachable = tank.status === 'online' || tank.status === 'degraded'
  return (
    <>
      <div><p className="text-sm font-medium">{tank.name}</p><p className="text-sm text-muted-foreground">{current ? `Running ${current}` : 'Version unknown'}</p>{state && <p role="status" className={failed ? 'text-sm text-destructive' : 'text-sm'}>{state}</p>}</div>
      <div className="flex gap-2">
        <select aria-label={`Version for ${tank.name}`} value={version} onChange={(e) => setPicked(e.target.value)} className="h-11 rounded-lg border border-input bg-transparent px-3 text-sm dark:bg-input/12">
          {images.map((f) => <option key={f.version} value={f.version}>{f.version}</option>)}
        </select>
        <Button size="lg" disabled={!reachable || !version || version === current || busy || start.isPending} onClick={() => setConfirm(true)}>{verb}</Button>
      </div>
      <Confirm open={confirm} title={`${verb} ${tank.name} to ${version}?`} description={`${back ? `This replaces ${current} with an older version. ` : ''}The tank restarts when the download finishes. Its relays go to their safe settings for a few seconds.`} confirm={verb} busy={start.isPending} onClose={() => setConfirm(false)} onConfirm={() => start.mutate()} />
    </>
  )
}

export function FirmwareCard() {
  const qc = useQueryClient()
  const tanks = Object.values(useTanks().data ?? {})
  const images = useQuery({ queryKey: ['firmware'], queryFn: api.firmware })
  const [file, setFile] = useState<File | null>(null), [version, setVersion] = useState(''), [sig, setSig] = useState(''), [notes, setNotes] = useState(''), [key, setKey] = useState(0)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['firmware'] })
  const upload = useMutation({
    mutationFn: () => api.uploadFirmware(file!, version.trim(), sig.trim(), notes.trim()),
    onSuccess: () => { toast.success(`Firmware ${version.trim()} uploaded`, { description: 'No tank is updated until you choose it.' }); setFile(null); setVersion(''); setSig(''); setNotes(''); setKey((k) => k + 1); refresh() },
    onError: (e) => toast.error(e.message),
  })
  const [doomed, setDoomed] = useState<Firmware | null>(null)
  const remove = useMutation({ mutationFn: (f: Firmware) => api.delFirmware(f.version, !!f.kept), onSettled: () => { setDoomed(null); refresh() }, onError: (e) => toast.error(e.message) })
  const list = images.data?.firmware ?? []
  const submit = (e: FormEvent) => { e.preventDefault(); if (file && version && sig && !upload.isPending) upload.mutate() }
  return (
    <div className="flex flex-col gap-4">
      {list.length > 0 && tanks.length > 0 && <ul className="divide-y rounded-2xl bg-card shadow-surface">{tanks.map((t, i) => <Near key={t.id} keep height={68} first={i < 12} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" stand={<p className="text-sm font-medium">{t.name}</p>}>{() => <TankUpdate tank={t} images={list} />}</Near>)}</ul>}
      {list.length > 0 ? (
        <ul className="divide-y rounded-2xl bg-card shadow-surface">
          {list.map((f) => (
            <li key={f.version} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm"><span className="font-mono font-medium">{f.version}</span><span className="text-muted-foreground">, {Math.round(f.size / 1024)} KB{f.created != null && `, uploaded ${new Date(f.created * 1000).toLocaleDateString()}`}{f.kept && ' · kept for rollback'}</span></p>
                {f.notes && <p className="text-sm text-muted-foreground">{f.notes}</p>}
              </div>
              <Button variant="destructive" disabled={remove.isPending} onClick={() => (f.kept ? setDoomed(f) : remove.mutate(f))}>Delete {f.version}</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{images.isPending ? 'Loading…' : images.isError ? 'Could not load the firmware list.' : 'No firmware uploaded yet.'}</p>}
      <Confirm open={!!doomed} title={`Delete ${doomed?.version}?`} description="This version is kept so a tank can be rolled back to it. Once deleted you cannot roll back to it from here." confirm="Delete anyway" danger typed={doomed?.version}
        busy={remove.isPending} onClose={() => setDoomed(null)} onConfirm={() => remove.mutate(doomed!)} />
      <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-surface">
        <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Firmware file (.bin)
          <FileInput key={key} accept=".bin" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Version
          <Input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="3.0.1" autoComplete="off" className="h-11 w-40 font-mono text-foreground" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Signature (from the build)
          <Input value={sig} onChange={(e) => setSig(e.target.value)} autoComplete="off" spellCheck={false} className="h-11 font-mono text-foreground" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">What changed (optional)
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} autoComplete="off" className="h-11 text-foreground" />
        </label>
        <Button type="submit" size="lg" className="w-fit" disabled={!file || !version.trim() || !sig.trim() || upload.isPending}><Upload aria-hidden />Upload firmware</Button>
      </form>
    </div>
  )
}
