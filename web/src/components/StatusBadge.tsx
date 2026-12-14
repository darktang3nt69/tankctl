import { AlertTriangle, CheckCircle2, CircleOff, Loader2, XOctagon } from 'lucide-react'
import type { Conn } from '@/lib/status'
import { cn } from '@/lib/utils'

const ICON = { ok: CheckCircle2, warn: AlertTriangle, muted: CircleOff, pending: Loader2, bad: XOctagon }
const CLS = { ok: 'bg-primary/10 text-primary', warn: 'bg-warning/15 text-warning', muted: 'bg-muted text-muted-foreground', pending: 'bg-muted text-muted-foreground', bad: 'bg-destructive/10 text-destructive' }

export function StatusBadge({ conn }: { conn: Conn }) {
  const Icon = ICON[conn.tone]                                        // icon + word: colour never carries meaning alone
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium', CLS[conn.tone])}>
      <Icon className={cn('size-4', conn.tone === 'pending' && 'animate-spin')} aria-hidden />{conn.label}
    </span>
  )
}
