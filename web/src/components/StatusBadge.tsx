import { AlertTriangle, CheckCircle2, CircleOff, Clock, Loader2, XOctagon } from 'lucide-react'
import { ago, type Conn } from '@/lib/status'
import { cn } from '@/lib/utils'

const ICON = { ok: CheckCircle2, warn: AlertTriangle, muted: CircleOff, pending: Loader2, bad: XOctagon }
const CLS = { ok: 'bg-success/10 text-success', warn: 'bg-warning/15 text-warning', muted: 'bg-muted text-muted-foreground', pending: 'bg-muted text-muted-foreground', bad: 'bg-destructive/10 text-destructive' }

export function StatusBadge({ conn }: { conn: Conn }) {
  const Icon = ICON[conn.tone]                                        // icon + word: colour never carries meaning alone
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium', CLS[conn.tone])}>
      <Icon className={cn('size-4', conn.tone === 'pending' && 'animate-spin')} aria-hidden />{conn.label}
    </span>
  )
}

/** Replaces fading: words and an icon say the numbers are old, and they stay readable. */
export function StaleNote({ conn, lastSeen, className }: { conn: Conn; lastSeen: number | null; className?: string }) {
  if (!conn.stale || conn.label === 'Offline' || conn.label === 'Saved') return null      // these already say when the tank was last seen
  return <p className={cn('flex items-center gap-1.5 text-sm text-warning', className)}><Clock className="size-4 shrink-0" aria-hidden />Old data{lastSeen != null && `: last update ${ago(Date.now() / 1000 - lastSeen)}`}</p>
}
