import { AlertTriangle, CheckCircle2, CircleOff, Loader2, XOctagon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Conn } from '@/lib/status'

const ICON = { ok: CheckCircle2, warn: AlertTriangle, muted: CircleOff, pending: Loader2, bad: XOctagon }
const CLS = { ok: 'text-emerald-600 dark:text-emerald-400', warn: 'text-amber-600 dark:text-amber-400', muted: 'text-muted-foreground', pending: 'text-muted-foreground', bad: 'text-destructive' }

export function StatusBadge({ conn }: { conn: Conn }) {
  const Icon = ICON[conn.tone]                                        // icon + word: colour never carries meaning alone
  return <Badge variant="outline" className={CLS[conn.tone]}><Icon className={conn.tone === 'pending' ? 'animate-spin' : ''} />{conn.label}</Badge>
}
