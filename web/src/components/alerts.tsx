import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toUnit, type Prefs } from '@/lib/prefs'

export type Params = Record<string, number | null | undefined>

// what each rule type can be tuned on; `pair` marks a low/high limit, where an empty box means "no limit"
const FIELDS: Record<string, { k: string; label: string; step?: string; pair?: boolean }[]> = {
  temp_range: [{ k: 'min_c', label: 'Alert below (°C)', step: '0.5', pair: true }, { k: 'max_c', label: 'Alert above (°C)', step: '0.5', pair: true }],
  tds_range: [{ k: 'min', label: 'Alert below (ppm)', pair: true }, { k: 'max', label: 'Alert above (ppm)', pair: true }],
  wifi_weak: [{ k: 'rssi', label: 'Signal weaker than (dBm)' }],
}
// mirrors DEFAULT_PARAMS in hub/app/alerts/rules.py, so a box shows what is in force
export const RULE_DEFAULTS: Record<string, Record<string, number>> = {
  device_offline: { for_s: 60 }, connection_fault: { for_s: 0 }, temp_range: { min_c: 20, max_c: 30, for_s: 30 }, tds_range: { for_s: 60 }, sensor_invalid: { for_s: 120 },
  cutoff_tripped: { for_s: 0 }, time_untrusted: { for_s: 300 }, config_invalid: { for_s: 0 }, wifi_weak: { rssi: -80, for_s: 300 },
}
const WAIT = { k: 'for_s', label: 'Wait before alerting (seconds)' }

/** One line saying what a rule is set to, e.g. "20–30 °C · alerts after 30 s". */
export function limitSummary(type: string, p: Params, unit: Prefs['unit'] = 'C'): string {
  const temp = type === 'temp_range'
  const [lo, hi] = temp ? [p.min_c, p.max_c] : [p.min, p.max]
  const n = (v: number) => String(temp ? Math.round(toUnit(v, unit) * 10) / 10 : v), u = temp ? ` °${unit}` : ' ppm'
  const range = type === 'wifi_weak' ? `weaker than ${p.rssi} dBm`
    : !temp && type !== 'tds_range' ? ''
    : lo != null && hi != null ? `${n(lo)}–${n(hi)}${u}` : lo != null ? `below ${n(lo)}${u}` : hi != null ? `above ${n(hi)}${u}` : 'no limits set'
  const wait = p.for_s ? `alerts after ${p.for_s} s` : 'alerts at once'
  return range ? `${range} · ${wait}` : wait
}

export function TempLimits({ type = 'temp_range', params, busy = false, unit = 'C', onSave, onChange }: { type?: string; params: Params; busy?: boolean; unit?: Prefs['unit']; onSave?: (p: Params, done: () => void) => void; onChange?: (p: Params | null, bad: boolean) => void }) {
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const fields: { k: string; label: string; step?: string; pair?: boolean }[] = [...(FIELDS[type] ?? []), WAIT]
  const val = (k: string) => draft?.[k] ?? String(params[k] ?? '')
  const pair = fields.filter((f) => f.pair)
  const bad = pair.length === 2 && val(pair[0].k) !== '' && val(pair[1].k) !== '' && Number(val(pair[0].k)) >= Number(val(pair[1].k))
  const output = (typed: Record<string, string> | null) => {
    const out: Params = {}
    for (const f of fields) {
      const v = typed?.[f.k] ?? String(params[f.k] ?? '')
      if (f.pair) out[f.k] = v === '' ? null : Number(v)
      else if (v !== '' && v !== String(params[f.k] ?? '')) out[f.k] = Number(v)
    }
    return out
  }
  const wrong = (typed: Record<string, string> | null) => {
    const [lo, hi] = pair.map((f) => typed?.[f.k] ?? String(params[f.k] ?? ''))
    return pair.length === 2 && lo !== '' && hi !== '' && Number(lo) >= Number(hi)
  }
  const type_ = (k: string, v: string) => { const next = { ...draft, [k]: v }; setDraft(next); onChange?.(output(next), wrong(next)) }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    onSave?.(output(draft), () => setDraft(null))                          // keep what was typed until the hub confirms
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        {fields.map((f) => (
          <label key={f.k} className="flex flex-col gap-1 text-sm text-muted-foreground">
            {f.label}{unit === 'F' && f.label.endsWith('(°C)') && val(f.k) !== '' && !Number.isNaN(Number(val(f.k))) && <span className="text-xs">= {Math.round(toUnit(Number(val(f.k)), 'F'))} °F</span>}
            <Input name={f.k} type="number" inputMode="decimal" step={f.step ?? '1'} min={f.k === 'for_s' ? 0 : undefined} autoComplete="off" className="h-11 w-32 font-mono text-foreground" value={val(f.k)} onChange={(e) => type_(f.k, e.target.value)} />
          </label>
        ))}
        {onSave && <Button type="submit" size="lg" disabled={!draft || bad || busy}>Save limits</Button>}
      </div>
      {bad && <p role="alert" className="text-sm text-destructive">The lower limit must be below the upper one.</p>}
      {pair.length === 2 && val(pair[0].k) === '' && val(pair[1].k) === '' && <p className="text-sm text-warning">No limits set, so this alert never fires.</p>}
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
