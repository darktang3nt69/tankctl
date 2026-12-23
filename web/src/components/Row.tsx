import type { ReactNode } from 'react'
import { BellOff } from 'lucide-react'
import { limitSummary, RULE_DEFAULTS, TempLimits, type Params } from '@/components/alerts'
import { Reveal } from '@/components/motion'
import { watches } from '@/components/notice'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Rule } from '@/lib/api'
import type { Prefs } from '@/lib/prefs'
import { ruleName } from '@/lib/present'
import { cn } from '@/lib/utils'

export const LIST = 'divide-y overflow-hidden rounded-2xl bg-card ring-1 ring-foreground/10'

/** One line of a list: title (and a summary), this tank's own mark with a way back to global, and an optional control on the right. */
export function Row({ title, summary, off, custom, onReset, busy, aside, children }: { title: string; summary?: string; off?: boolean; custom?: boolean; onReset?: () => void; busy?: boolean; aside?: ReactNode; children?: ReactNode }) {
  return (
    <li className={cn('flex flex-col gap-1 px-4 py-3 transition-colors duration-200', off && 'bg-background/60')}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-28">
          <div className="flex flex-wrap items-center gap-2">
            {off && <BellOff className="pop size-4 shrink-0 text-muted-foreground" aria-hidden />}
            <h3 className={cn('text-sm font-medium transition-colors duration-200', off && 'text-muted-foreground')}>{title}</h3>
            {custom && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">Custom</span>}
          </div>
          {summary && <p className="text-sm text-muted-foreground">{summary}</p>}
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {custom && <Button variant="outline" size="sm" disabled={busy} aria-label={`Use the global setting for ${title}`} onClick={onReset}>Use global</Button>}
          {aside}
        </span>
      </div>
      {children}
    </li>
  )
}

/** An alert rule: what it is set to, a switch, and its limits behind Edit. */
export function RuleRow({ rule, unit, busy, note, custom, onReset, open, onOpen, onToggle, onSave }: {
  rule: Rule; unit: Prefs['unit']; busy: boolean; note?: string; custom?: boolean; onReset?: () => void
  open: boolean; onOpen: (open: boolean) => void; onToggle: (enabled: boolean) => void; onSave: (p: Params, done: () => void) => void
}) {
  const name = ruleName(rule.name), params = { ...RULE_DEFAULTS[rule.type], ...rule.params }
  return (
    <Row title={name} off={!rule.enabled} summary={rule.enabled ? [note, limitSummary(rule.type, params, unit)].filter(Boolean).join(' · ') : `Off: no warning if ${watches(rule.type)}.`} custom={custom} onReset={onReset} busy={busy}
      aside={<>
        <Button variant={open ? 'secondary' : 'outline'} size="sm" aria-expanded={open} aria-label={`Edit limits for ${name}`} onClick={() => onOpen(!open)}>Edit</Button>
        <Switch checked={!!rule.enabled} label={name} disabled={busy} onChange={onToggle} />
      </>}>
      <Reveal show={open} gap={4}><div className="pt-2"><TempLimits key={JSON.stringify([rule.id, rule.params])} type={rule.type} params={params} unit={unit} busy={busy} onSave={onSave} /></div></Reveal>
    </Row>
  )
}
