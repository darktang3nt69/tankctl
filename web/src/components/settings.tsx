/** Sections of the Settings page. Each one is self-contained: it reads and writes its own data and says what happened. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, Database, LogOut, Pencil, Plus, Power, Trash2, type LucideIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { EVERY, say, settingsNotice } from '@/components/notice'
import { AddTank } from '@/components/AddTank'
import { EditTank } from '@/components/EditTank'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FileInput } from '@/components/FileInput'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, type About, type HubSettings } from '@/lib/api'
import { Near } from '@/components/Near'
import { SAVED, useTanks } from '@/lib/live-provider'
import { hhmm, usePrefs } from '@/lib/prefs'
import { Pill } from '@/components/motion'
import { fade } from '@/lib/fade'
import { forgetSaved } from '@/lib/saved-query'
import { uptimeNow } from '@/lib/status'
import { REMIND, RETENTION, backupLabel, bytes, markDownloaded, passwordProblem, remindLabel, retentionLabel, tokenProblem, uptimeText } from '@/lib/settings'
import { ago, connectivity } from '@/lib/status'
import { cn } from '@/lib/utils'

const fail = (e: Error) => toast.error(e.message)
export const SELECT = 'h-11 rounded-lg border border-input bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/12 md:text-sm'

export function Section({ id, title, Icon, note, children }: { id: string; title: string; Icon: LucideIcon; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="flex scroll-mt-32 items-center gap-2 text-lg font-semibold"><Icon className="size-5 text-muted-foreground" aria-hidden />{title}</h2>
      {note && <p className="mb-3 text-sm text-muted-foreground">{note}</p>}
      <Card className={cn('py-0', !note && 'mt-3')}><CardContent className="flex flex-col gap-5 p-4">{children}</CardContent></Card>
    </section>
  )
}

/** One-of-few choice shown as a row of buttons (radio semantics, 44 px targets). */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`ch-${label}`} className="text-sm text-muted-foreground">{label}</span>
      <div role="radiogroup" aria-labelledby={`ch-${label}`} className="flex w-fit flex-wrap gap-1 rounded-2xl bg-muted p-1">
        {options.map(([v, text]) => (
          <label key={v} className={cn('press relative isolate flex min-h-11 cursor-pointer items-center rounded-lg px-4 text-sm font-medium has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/60', value === v ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {value === v && <Pill group={`choice-${label}`} className="bg-background shadow-sm" />}<input type="radio" name={label} className="sr-only" checked={value === v} onChange={() => onChange(v)} />{text}
          </label>
        ))}
      </div>
    </div>
  )
}

export function Confirm({ open, title, description, confirm, cancel = 'Cancel', danger, busy, typed, onConfirm, onClose, children }: {
  open: boolean; title: string; description: string; confirm: string; cancel?: string; danger?: boolean; busy?: boolean; typed?: string; onConfirm: () => void; onClose: () => void; children?: ReactNode
}) {
  const [val, setVal] = useState('')
  useEffect(() => { if (!open) setVal('') }, [open])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        {children}
        {typed && <div className="flex flex-col gap-1.5"><Label htmlFor="typed-confirm">Type <span className="font-mono font-semibold">{typed}</span> to confirm</Label><Input id="typed-confirm" value={val} onChange={(e) => setVal(e.target.value)} autoComplete="off" spellCheck={false} className="h-11" /></div>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="lg" disabled={busy} onClick={onClose}>{cancel}</Button>
          <Button variant={danger ? 'destructive' : 'default'} size="lg" disabled={busy || (!!typed && val.trim() !== typed)} onClick={onConfirm}>{confirm}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ---------------------------------------------------------------- account */

export function PasswordForm() {
  const qc = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: ({ old, next }: { old: string; next: string }) => api.changePassword(old, next),
    onSuccess: () => { toast.success('Password changed. Sign in again.'); void qc.resetQueries() },       // the hub ends every session, this one included
    onError: (e) => setProblem(e.message),
  })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), old = String(f.get('old')), next = String(f.get('new')), again = String(f.get('again'))
    const p = passwordProblem(old, next, again); setProblem(p)
    if (!p) change.mutate({ old, next })
  }
  const field = (name: string, label: string, auto: string) => (
    <div className="flex flex-col gap-1.5"><Label htmlFor={`pw-${name}`}>{label}</Label><Input id={`pw-${name}`} name={name} type="password" autoComplete={auto} className="h-11" /></div>
  )
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Change password">
      <h3 className="font-medium">Change password</h3>
      <input type="text" name="username" autoComplete="username" defaultValue={String(qc.getQueryData<{ user?: string }>(['me'])?.user ?? '')} readOnly tabIndex={-1} aria-hidden className="sr-only" />
      <div className="grid gap-4 md:grid-cols-3">
        <div className="flex flex-col gap-2"><p className="text-sm text-muted-foreground">Confirm it is you</p>{field('old', 'Current password', 'current-password')}</div>
        <div className="flex flex-col gap-2 md:col-span-2 md:border-l md:pl-4">
          <p className="text-sm text-muted-foreground">Choose a new password, at least 8 characters</p>
          <div className="grid gap-3 sm:grid-cols-2">{field('new', 'New password', 'new-password')}{field('again', 'Repeat new password', 'new-password')}</div>
        </div>
      </div>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <div className="flex flex-wrap items-center gap-3"><Button type="submit" size="lg" className="w-fit" disabled={change.isPending}>Change password</Button>
      <p className="text-sm text-muted-foreground">You will be signed out everywhere and asked to sign in again.</p></div>
    </form>
  )
}

export function TokensCard() {
  const qc = useQueryClient()
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: api.tokens })
  const [name, setName] = useState(''), [fresh, setFresh] = useState<{ name: string; token: string } | null>(null), [revoke, setRevoke] = useState<string | null>(null)
  const names = tokens.data?.tokens ?? [], problem = name === '' ? null : tokenProblem(name, names)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['tokens'] })
  const add = useMutation({ mutationFn: api.addToken, onSuccess: (t) => { setFresh(t); setName('') }, onSettled: refresh, onError: fail })
  const del = useMutation({ mutationFn: api.delToken, onSuccess: () => setRevoke(null), onSettled: refresh, onError: fail })
  const submit = (e: FormEvent) => { e.preventDefault(); if (!tokenProblem(name, names)) add.mutate(name.trim()) }
  return (
    <div className="flex flex-col gap-3">
      <div><h3 className="font-medium">Access tokens</h3><p className="text-sm text-muted-foreground">For scripts and other programs that talk to the hub. A token acts as you, so keep it private.</p></div>
      {names.length > 0 && (
        <ul className="divide-y rounded-lg ring-1 ring-foreground/10">
          {names.map((n) => (
            <li key={n} className="flex min-h-14 items-center justify-between gap-3 px-3"><span className="min-w-0 break-all font-mono text-sm">{n}</span>
              <Button variant="destructive" size="icon" aria-label={`Revoke ${n}`} onClick={() => setRevoke(n)}><Trash2 className="size-5" aria-hidden /></Button></li>
          ))}
        </ul>
      )}
      {fresh && (
        <div role="status" className="flex flex-col gap-2 rounded-lg bg-warning/15 p-3">
          <p className="text-sm font-medium">Copy the token for “{fresh.name}” now. It is shown only once.</p>
          <div className="flex gap-2">
            <Input readOnly aria-label="New token" value={fresh.token} className="h-11 font-mono text-sm" onFocus={(e) => e.target.select()} />
            <Button variant="outline" size="lg" onClick={() => navigator.clipboard?.writeText(fresh.token).then(() => toast.success('Token copied', { description: 'Paste it where it is needed. It is shown only once.' }), () => toast.error('Could not copy. Select it and copy by hand.'))}><Copy aria-hidden />Copy</Button>
          </div>
          <Button variant="outline" size="lg" className="w-fit" onClick={() => setFresh(null)}>I have copied it</Button>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5"><Label htmlFor="token-name">Name</Label><Input id="token-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="laptop" autoComplete="off" spellCheck={false} className="h-11 w-48" aria-invalid={!!problem} /></div>
        <Button type="submit" size="lg" disabled={!name.trim() || !!problem || add.isPending}><Plus aria-hidden />Create token</Button>
      </form>
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <Confirm open={!!revoke} title={`Revoke “${revoke}”?`} description="Anything using this token stops working straight away." confirm="Yes, revoke it" danger busy={del.isPending} onConfirm={() => revoke && del.mutate(revoke)} onClose={() => setRevoke(null)} />
    </div>
  )
}

export function SignOut() {
  const qc = useQueryClient()
  const [ask, setAsk] = useState(false)
  const here = useMutation({ mutationFn: api.logout, onSuccess: () => { localStorage.removeItem(SAVED); forgetSaved(); return qc.resetQueries() }, onError: (e) => toast.error(`Could not sign out: ${e.message}`) })
  const out = useMutation({ mutationFn: api.logoutAll, onSuccess: () => void qc.resetQueries(), onError: fail })
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">Sign out</h3>
      <p className="text-sm text-muted-foreground">Of this browser, or of every browser at once. Access tokens keep working.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="lg" loading={here.isPending} onClick={() => here.mutate()}><LogOut aria-hidden />Sign out</Button>
        <Button variant="outline" size="lg" onClick={() => setAsk(true)}>Sign out everywhere</Button>
      </div>
      <Confirm open={ask} title="Sign out everywhere?" description="Every phone and computer signed in to the hub will need the password again." confirm="Yes, sign out" busy={out.isPending} onConfirm={() => out.mutate()} onClose={() => setAsk(false)} />
    </div>
  )
}

/* ------------------------------------------------------------------ tanks */

export function TanksCard() {
  const qc = useQueryClient()
  const tanks = useTanks()
  const [adding, setAdding] = useState(false), [reboot, setReboot] = useState<string | null>(null), [remove, setRemove] = useState<string | null>(null), [typed, setTyped] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  useEffect(() => { if (!remove) setTyped('') }, [remove])
  const list = Object.values(tanks.data ?? {}), target = (id: string | null) => list.find((t) => t.id === id)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['tanks'] })
  const reb = useMutation({ mutationFn: api.reboot, onSuccess: () => { toast.success('Restarting. It is back in about a minute.'); setReboot(null) }, onError: (e) => { fail(e); setReboot(null) } })
  const del = useMutation({ mutationFn: ({ id, purge }: { id: string; purge: boolean }) => api.delTank(id, purge), onSuccess: () => setRemove(null), onSettled: refresh, onError: fail })
  const now = Date.now() / 1000
  return (
    <>
      {list.length === 0 && <p className="text-sm text-muted-foreground">No tanks yet.</p>}
      <ul className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list.map((t, i) => (
          <Near key={t.id} height={270} first={i < 9} className="flex flex-col gap-3 rounded-lg p-3 ring-1 ring-foreground/10" stand={<span className="font-medium">{t.name}</span>}>{() => (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{t.name}</span><StatusBadge conn={connectivity(t, now)} /></div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Device id</dt><dd className="min-w-0 break-all font-mono">{t.id}</dd>
                <dt className="text-muted-foreground">Address</dt><dd className="break-all font-mono">{t.address ?? '—'}</dd>
                <dt className="text-muted-foreground">Firmware</dt><dd className="font-mono">{t.state?.fw ?? '—'}</dd>
                <dt className="text-muted-foreground">Last seen</dt><dd>{t.last_seen == null ? 'never' : ago(now - t.last_seen)}</dd>
                {t.state?.uptime_s != null && <><dt className="text-muted-foreground">Running for</dt><dd>{uptimeText(uptimeNow(t.state, Date.now() / 1000)!)}</dd></>}
              </dl>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="lg" disabled={t.status !== 'online' && t.status !== 'degraded'} onClick={() => setReboot(t.id)}><Power aria-hidden />Restart device</Button>
                {t.status !== 'online' && t.status !== 'degraded' && <p className="basis-full text-sm text-muted-foreground">The device must be online to restart. Power-cycle it by hand if it does not come back.</p>}
                <Button variant="outline" size="lg" onClick={() => setEdit(t.id)}><Pencil aria-hidden />Edit</Button>
                <Button variant="destructive" size="lg" onClick={() => setRemove(t.id)}><Trash2 aria-hidden />Remove</Button>
              </div>
            </>
          )}</Near>
        ))}
      </ul>
      <Button size="lg" className="w-fit" onClick={() => setAdding(true)}><Plus aria-hidden />Add a tank</Button>
      <AddTank open={adding} onClose={() => setAdding(false)} />
      {target(edit) && <EditTank key={edit} tank={target(edit)!} onClose={() => setEdit(null)} />}
      <Confirm open={!!reboot} title={`Restart ${target(reboot)?.name ?? 'the device'}?`} description="Readings pause for about a minute. Its schedule carries on afterwards; a manual switch is forgotten." confirm="Yes, restart" busy={reb.isPending} onConfirm={() => reboot && reb.mutate(reboot)} onClose={() => setReboot(null)} />
      <Dialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove {target(remove)?.name ?? 'this tank'}?</DialogTitle><DialogDescription>The hub stops talking to the device. The device keeps running its own schedule.</DialogDescription></DialogHeader>
          <div className="flex flex-col gap-2">
            <Button size="lg" variant="outline" onClick={() => setRemove(null)}>Cancel</Button>
            <Button size="lg" variant="destructive" disabled={del.isPending} onClick={() => remove && del.mutate({ id: remove, purge: false })}>Remove, keep its history</Button>
            <Label htmlFor="typed-name" className="mt-2 text-sm text-muted-foreground">To also delete its history, type <span className="font-semibold text-foreground">{target(remove)?.name}</span></Label>
            <Input id="typed-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="h-11" />
            <Button size="lg" variant="destructive" disabled={del.isPending || typed.trim() !== target(remove)?.name} onClick={() => remove && del.mutate({ id: remove, purge: true })}>Remove and delete its history</Button>
          </div>
          <p className="text-sm text-muted-foreground">Deleted history cannot be brought back.</p>
        </DialogContent>
      </Dialog>
    </>
  )
}

/* ----------------------------------------------------------------- alerts */

export function TimingForm({ s }: { s: HubSettings }) {
  const qc = useQueryClient(), [prefs] = usePrefs()
  const [q, setQ] = useState(s.quiet), [remind, setRemind] = useState(s.remind_after_min)
  const dirty = JSON.stringify([q, remind]) !== JSON.stringify([s.quiet, s.remind_after_min])
  const save = useMutation({ mutationFn: () => api.saveSettings({ quiet: q, remind_after_min: remind }),
    onSuccess: () => say(['Notification times saved', `${EVERY}: ${[{ quiet: q }, { remind_after_min: remind }].map((b) => settingsNotice(b, '', prefs.clock)[0].toLowerCase()).join('; ')}.`]), onSettled: () => void qc.invalidateQueries({ queryKey: ['settings'] }), onError: fail })
  const bad = q.enabled && q.start === q.end
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!bad) save.mutate() }}>
      <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm font-medium has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/60">
        <input type="checkbox" className="size-5 accent-primary" checked={q.enabled} onChange={(e) => setQ({ ...q, enabled: e.target.checked })} />Quiet hours
      </label>
      <p className="-mt-3 text-sm text-muted-foreground">Warnings wait until the quiet period ends. Critical alerts always come through, and everything still shows on the Alerts page.</p>
      {q.enabled && (
        <div className="flex flex-wrap gap-3">
          {(['start', 'end'] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1.5 text-sm text-muted-foreground">{k === 'start' ? 'From' : 'Until'}
              <Input type="time" value={q[k]} required onChange={(e) => setQ({ ...q, [k]: e.target.value })} className="h-11 w-36 font-mono text-foreground" />
              {prefs.clock === '12h' && q[k] && <span className="text-xs">{hhmm(q[k], '12h')}</span>}
            </label>
          ))}
        </div>
      )}
      {bad && <p role="alert" className="text-sm text-destructive">Start and end cannot be the same time.</p>}
      <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Remind me again if it is still wrong
        <select className={cn(SELECT, 'w-56 text-foreground')} value={remind} onChange={(e) => setRemind(Number(e.target.value))}>{REMIND.map((m) => <option key={m} value={m}>{remindLabel(m)}</option>)}</select>
      </label>
      <Button type="submit" size="lg" className="w-fit" disabled={!dirty || bad || save.isPending}>Save</Button>
    </form>
  )
}

/* ------------------------------------------------------------------- data */

export function DataCard({ s, about }: { s: HubSettings; about?: About }) {
  const qc = useQueryClient()
  const [days, setDays] = useState(90), [ask, setAsk] = useState(false)
  const [shorter, setShorter] = useState<number | null>(null)
  const keep = useMutation({ mutationFn: (d: number) => api.saveSettings({ retention_days: d }), onSuccess: (_d, d) => say(settingsNotice({ retention_days: d }, EVERY, '24h')), onSettled: () => void qc.invalidateQueries({ queryKey: ['settings'] }), onError: fail })
  const prune = useMutation({ mutationFn: () => api.prune(days), onSuccess: (r) => { toast.success(`Deleted ${r.deleted.toLocaleString()} readings.`); setAsk(false) }, onSettled: () => void qc.invalidateQueries({ queryKey: ['about'] }), onError: fail })
  return (
    <>
      <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">How long to keep readings
        <select className={cn(SELECT, 'w-56 text-foreground')} value={s.retention_days} onChange={(e) => { const d = Number(e.target.value); if (d !== 0 && (s.retention_days === 0 || d < s.retention_days)) setShorter(d); else keep.mutate(d) }}>{RETENTION.map((d) => <option key={d} value={d}>{retentionLabel(d)}</option>)}</select>
        <span>Older readings are removed once a day.</span>
      </label>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">Delete readings older than
          <select className={cn(SELECT, 'w-40 text-foreground')} value={days} onChange={(e) => setDays(Number(e.target.value))}>{RETENTION.filter(Boolean).map((d) => <option key={d} value={d}>{d} days</option>)}</select>
        </label>
        <Button variant="destructive" size="lg" onClick={() => setAsk(true)}><Trash2 aria-hidden />Delete now</Button>
      </div>
      <Confirm open={shorter !== null} title={`Keep only ${shorter} days of readings?`} description="Older readings are deleted at the next daily clean-up, and cannot be brought back." confirm="Yes, keep less" danger busy={keep.isPending} onConfirm={() => shorter !== null && keep.mutate(shorter, { onSuccess: () => setShorter(null) })} onClose={() => setShorter(null)} />
      <Confirm open={ask} title={`Delete readings older than ${days} days?`} description="This cannot be undone. Alerts, settings and tanks are not touched." confirm="Yes, delete them" danger typed="delete" busy={prune.isPending} onConfirm={() => prune.mutate()} onClose={() => setAsk(false)} />
      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Backup</h3>
        <p className="text-sm text-muted-foreground">{about?.backup.latest ? `Latest automatic backup: ${about.backup.at ? `${new Date(about.backup.at * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}, ${ago(Date.now() / 1000 - about.backup.at)}` : about.backup.latest}. The newest ${about.backup.count} are kept.` : 'No automatic backup yet.'}</p>
        <Button asChild variant="outline" size="lg" className="w-fit"><a href="/api/v1/backup/download" download onClick={markDownloaded}><Database aria-hidden />Download a copy now</a></Button>
        <p className="text-sm text-muted-foreground">The file holds everything: tanks and their device tokens, alert rules, notification addresses, settings, history and the password. Keep it private. Display choices live in the browser and are not in it.</p>
      </div>
      <RestoreCard />
    </>
  )
}

const MAX_BACKUP = 256 * 2 ** 20
export function RestoreCard() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['backups'], queryFn: api.backups })
  const files = list.data?.backups ?? [], [{ clock }] = usePrefs()
  const [pick, setPick] = useState(''), [upload, setUpload] = useState<File | null>(null), [ask, setAsk] = useState<{ what: string; run: () => Promise<unknown> } | null>(null)
  const go = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => { toast.success('Restored. Sign in again.'); setAsk(null); void qc.resetQueries() },           // the restored data has its own sessions and password
    onError: (e) => { fail(e); setAsk(null) },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['backups'] }),              // a safety copy may have been written even when the restore failed
  })
  const chosen = files.find((f) => f.name === (pick || files[0]?.name))
  return (
    <div className="flex flex-col gap-3">
      <div><h3 className="font-medium">Restore</h3><p className="text-sm text-muted-foreground">Put everything back as it was in a backup: tanks, alert rules, notification addresses, settings, history and the password.</p></div>
      {files.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">From the hub’s own backups
            <select className={cn(SELECT, 'max-w-full text-foreground')} value={chosen?.name ?? ''} onChange={(e) => setPick(e.target.value)}>{files.map((f) => <option key={f.name} value={f.name}>{backupLabel(f, clock)}</option>)}</select>
          </label>
          <Button variant="outline" size="lg" disabled={!chosen || go.isPending} onClick={() => chosen && setAsk({ what: backupLabel(chosen, clock), run: () => api.restoreNamed(chosen.name) })}>Restore this one</Button>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="restore-file">From a file you downloaded</Label>
        <FileInput id="restore-file" accept=".db" className="w-full max-w-sm" onChange={(e) => setUpload(e.target.files?.[0] ?? null)} />
        {upload && upload.size > MAX_BACKUP && <p role="alert" className="text-sm text-destructive">That file is {bytes(upload.size)}. A TankCtl backup is never over 256 MB.</p>}
        <Button variant="outline" size="lg" className="w-fit" disabled={!upload || upload.size > MAX_BACKUP || go.isPending} onClick={() => upload && setAsk({ what: upload.name, run: () => api.restoreFile(upload) })}>Restore from this file</Button>
      </div>
      <Confirm open={!!ask} title="Replace everything with this backup?" description={ask?.what ?? ''} confirm="Yes, restore it" danger busy={go.isPending} onConfirm={() => ask && go.mutate(ask.run)} onClose={() => setAsk(null)}>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Tanks, alert rules, notification addresses, settings, readings and the password become what the backup holds.</li>
          <li>What is there now is saved first as “Saved before a restore”, so you can undo this from the same list.</li>
          <li>You will be signed out, and need the password the backup had.</li>
        </ul>
      </Confirm>
    </div>
  )
}

/* ---------------------------------------------------------------- display */

export function DisplayCard() {
  const { theme = 'system', setTheme } = useTheme()
  const [prefs, set] = usePrefs()
  return (
    <>
      <Choice label="Theme" value={theme as 'system' | 'light' | 'dark'} onChange={(t) => fade(() => setTheme(t))} options={[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]} />
      <Choice label="Temperature" value={prefs.unit} onChange={(unit) => set({ unit })} options={[['C', '°C'], ['F', '°F']]} />
      <Choice label="Clock" value={prefs.clock} onChange={(clock) => set({ clock })} options={[['24h', '24 hour'], ['12h', '12 hour']]} />
      <Choice label="Animation" value={prefs.motion} onChange={(motion) => set({ motion })} options={[['full', 'Moving'], ['reduced', 'Still']]} />
      <p className="text-sm text-muted-foreground">Saved in this browser only. The hub always stores °C; alert limits and alert messages stay in °C.</p>
    </>
  )
}

/* ------------------------------------------------------------------ about */

export function AboutCard({ about, failed }: { about?: About; failed?: boolean }) {
  if (!about) return failed ? <p role="alert" className="text-sm text-destructive">Could not load this information.</p> : <p className="text-sm text-muted-foreground">Loading…</p>
  const rows: [string, string][] = [
    ['Version', about.version], ['Running for', uptimeText(about.uptime_s)], ['Tanks', String(about.tanks)],
    ['Readings stored', `${about.samples.toLocaleString()}${about.oldest_sample ? `, since ${new Date(about.oldest_sample * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}`],
    ['Database size', bytes(about.db_bytes)],
  ]
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
      {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-mono">{v}</dd></div>)}
    </dl>
  )
}
