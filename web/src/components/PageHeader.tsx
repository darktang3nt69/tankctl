import type { ReactNode } from 'react'

/** A quiet title row. The moving water is kept for the tank itself and the sign-in screen, so it keeps meaning something. */
export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {children && <p className="text-sm text-muted-foreground">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
