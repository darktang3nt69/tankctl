import type { LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A titled block of the overview. */
export function Panel({ Icon, title, action, className, children }: { Icon: LucideIcon; title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cn('flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-4 shadow-surface ring-1 ring-foreground/6', className)}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <h2 id={id} className="flex items-center gap-2 text-xs font-semibold tracking-wider text-primary uppercase"><Icon className="size-4" aria-hidden />{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
