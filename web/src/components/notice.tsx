/** What a pop-up says after a change: the setting and its new value, then which tank it is for. */
import { BellOff } from 'lucide-react'
import { toast } from 'sonner'
import { limitSummary, RULE_DEFAULTS, type Params } from '@/components/alerts'
import { hhmm, type Prefs } from '@/lib/prefs'
import { ruleName } from '@/lib/present'
import { remindLabel } from '@/lib/settings'

export type Notice = [title: string, detail: string, tone?: 'off']           // 'off': fewer messages from now on, so it must not look like good news
export const say = ([title, description, tone]: Notice) => void (tone
  ? toast(title, { description, icon: <BellOff className="size-4" aria-hidden />, classNames: { toast: 'notice-off' } })
  : toast.success(title, { description }))
/** Who a global setting is for. */
export const EVERY = 'Every tank without its own setting'

type Quiet = { enabled: boolean; start: string; end: string }
const NAMES: Record<string, string> = { quiet: 'Quiet hours', remind_after_min: 'Reminders', retention_days: 'Keep readings', notify_targets: 'Alert destinations' }

/** `b` is the one setting that was sent to the hub. */
export function settingsNotice(b: Record<string, unknown>, who: string, clock: Prefs['clock'], targets: { id: number; name: string }[] = []): Notice {
  const [k, v] = Object.entries(b)[0]
  const out = (title: string, detail: string, tone?: 'off'): Notice => [title, `${who}: ${detail}`, tone]
  if (k === 'notify_targets') {
    if (v === null) return out('Alerts go to all destinations', 'new destinations are included too.')
    const names = targets.filter((t) => (v as number[]).includes(t.id)).map((t) => t.name)
    return names.length ? out(`Alerts go to ${names.join(' and ')}`, 'no other destination is used.') : out('Alerts are sent to no one', 'they still show in the app.', 'off')
  }
  if (v === null) return out(`${NAMES[k]} ${k === 'quiet' || k === 'remind_after_min' ? 'use' : 'uses'} the global setting`, 'its own setting is removed.')
  if (k === 'quiet') {
    const q = v as Quiet
    return q.enabled ? out(`Quiet hours on, ${hhmm(q.start, clock)} to ${hhmm(q.end, clock)}`, 'only critical alerts are sent then.') : out('Quiet hours off', 'alerts are sent at any time.')
  }
  const n = v as number
  if (k === 'remind_after_min') return n ? out(`Reminders ${remindLabel(n).toLowerCase()}`, 'repeated while an alert stays open.') : out('Reminders off', 'each alert is sent once.', 'off')
  if (k === 'retention_days') return n ? out(`Readings kept for ${n} days`, 'older ones are deleted overnight.') : out('All readings are kept', 'nothing is deleted.')
  const [count, unit] = n < 24 ? [n, 'hour'] : [n / 24, 'day']
  return n ? out(`Alerts paused for ${count} ${unit}${count === 1 ? '' : 's'}`, 'they still show in the app.', 'off') : out('Alerts are on again', 'the pause is cancelled.')
}

/** What each alert watches for, to finish "you will be told if …". */
const WATCHES: Record<string, string> = {
  device_offline: 'the tank stops answering', connection_fault: 'the tank refuses the hub or another device answers in its place',
  temp_range: 'the water is too cold or too warm', tds_range: 'the water reading leaves its limits', sensor_invalid: 'a sensor stops giving readings',
  cutoff_tripped: 'something is switched off for safety', time_untrusted: "the tank’s clock is not set", config_invalid: 'the tank cannot use its settings', wifi_weak: 'the Wi-Fi signal is weak',
}
export const watches = (type: string) => WATCHES[type] ?? 'this happens'

/** `same`: the tank's own setting now matches the global one, so it is no longer kept apart. */
export function ruleNotice(r: { type: string; name: string; params: Params }, what: 'on' | 'off' | 'limits' | 'global', who: string, unit: Prefs['unit'], same = false): Notice {
  const limits = limitSummary(r.type, { ...RULE_DEFAULTS[r.type], ...r.params }, unit)
  const detail = what === 'on' ? `you will be told if ${watches(r.type)} (${limits}).`
    : what === 'off' ? `no message, and no warning in the app, if ${watches(r.type)}.${r.type === 'cutoff_tripped' ? ' The tank still protects itself.' : ''}`
    : limits
  const title = { on: 'Alert on', off: 'Alert off', limits: 'Limits changed', global: 'Back to the global setting' }[what]
  return [`${title}: ${ruleName(r.name)}`, `${who}: ${detail}${same ? `${detail.endsWith('.') ? '' : '.'} Same as the global setting again.` : ''}`, what === 'off' ? 'off' : undefined]
}
