import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toUnit, type Prefs } from '@/lib/prefs'

export type Params = { min_c?: number | null; max_c?: number | null }

export function TempLimits({ params, busy = false, unit = 'C', onSave }: { params: Params; busy?: boolean; unit?: Prefs['unit']; onSave: (p: Params, done: () => void) => void }) {
  const [draft, setDraft] = useState<{ min: string; max: string } | null>(null)
  const min = draft?.min ?? String(params.min_c ?? ''), max = draft?.max ?? String(params.max_c ?? '')
  const bad = min !== '' && max !== '' && Number(min) >= Number(max)
  const num = (v: string) => (v === '' ? null : Number(v))
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy) onSave({ min_c: num(min), max_c: num(max) }, () => setDraft(null)) }       // keep what was typed until the hub confirms
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        {([['min', 'Alert below (°C)', min], ['max', 'Alert above (°C)', max]] as const).map(([k, label, v]) => (
          <label key={k} className="flex flex-col gap-1 text-sm text-muted-foreground">
            {label}{unit === 'F' && v !== '' && !Number.isNaN(Number(v)) && <span className="text-xs">= {Math.round(toUnit(Number(v), 'F'))} °F</span>}
            <Input name={`${k}-c`} type="number" inputMode="decimal" step="0.5" autoComplete="off" className="h-11 w-32 font-mono text-foreground" value={v} onChange={(e) => setDraft({ min, max, [k]: e.target.value })} />
          </label>
        ))}
        <Button type="submit" size="lg" disabled={!draft || bad || busy}>Save limits</Button>
      </div>
      {bad && <p role="alert" className="text-sm text-destructive">The lower limit must be below the upper one.</p>}
      {min === '' && max === '' && <p className="text-sm text-warning">No limits set, so this alert never fires.</p>}
    </form>
  )
}

// anyone who knows a public ntfy topic can read it, so the default is random
const randomTopic = () => 'tankctl-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('')

export type NewTarget = { kind: 'ntfy'; name: string; config: { topic: string; server?: string } } | { kind: 'discord'; name: string; config: { url: string } }

export function AddPhone({ busy, onAdd }: { busy: boolean; onAdd: (t: NewTarget) => void }) {
  const [topic, setTopic] = useState(randomTopic)
  const [server, setServer] = useState('')
  const ok = /^[A-Za-z0-9_-]{1,64}$/.test(topic) && (server === '' || /^https?:\/\/.+/.test(server))
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok) return; onAdd({ kind: 'ntfy', name: 'Phone', config: { topic, ...(server && { server }) } }); setTopic(randomTopic()); setServer('') }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <ol className="list-decimal pl-5 text-sm text-muted-foreground">
        <li>Install the ntfy app on your phone.</li>
        <li>In the app, subscribe to the topic below. Keep it private: anyone who knows it can read your alerts.</li>
        <li>Add it here, then send a test.</li>
      </ol>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ntfy-topic">ntfy topic</Label>
        <Input id="ntfy-topic" name="ntfy-topic" autoComplete="off" spellCheck={false} className="h-11 font-mono" value={topic} onChange={(e) => setTopic(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ntfy-server">Own ntfy server (leave empty for ntfy.sh)</Label>
        <Input id="ntfy-server" name="ntfy-server" type="url" inputMode="url" autoComplete="off" spellCheck={false} className="h-11" placeholder="https://ntfy.sh…" value={server} onChange={(e) => setServer(e.target.value)} />
      </div>
      <Button type="submit" size="lg" disabled={!ok || busy}>Add phone</Button>
    </form>
  )
}

const DISCORD = /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/

export function AddDiscord({ busy, onAdd }: { busy: boolean; onAdd: (t: NewTarget) => void }) {
  const [url, setUrl] = useState('')
  const ok = DISCORD.test(url.trim())
  const submit = (e: FormEvent) => { e.preventDefault(); if (!ok) return; onAdd({ kind: 'discord', name: 'Discord', config: { url: url.trim() } }); setUrl('') }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <ol className="list-decimal pl-5 text-sm text-muted-foreground">
        <li>In Discord, open the channel settings, then Integrations, then Webhooks, and make a new webhook.</li>
        <li>Copy its URL and paste it below. Treat it like a password: anyone with it can post in your channel.</li>
        <li>Add it here, then send a test.</li>
      </ol>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="discord-url">Discord webhook URL</Label>
        <Input id="discord-url" name="discord-url" type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className="h-11 font-mono" placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => setUrl(e.target.value)} />
        {url !== '' && !ok && <p role="alert" className="text-sm text-destructive">That does not look like a Discord webhook address.</p>}
      </div>
      <Button type="submit" size="lg" disabled={!ok || busy}>Add Discord</Button>
    </form>
  )
}
