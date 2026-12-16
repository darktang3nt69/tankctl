import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** A quiet title row. The moving water is kept for the tank itself and the sign-in screen, so it keeps meaning something. */
export function PageHeader({ Icon, title, children, actions }: { Icon: LucideIcon; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3 border-b pb-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary"><Icon className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {children && <p className="text-sm text-muted-foreground">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
