import { useState } from 'react'
import type { ComponentProps } from 'react'
import { Upload } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A coloured drop area over the real file input, so clicking, the keyboard and drag and drop stay the browser's own. */
export function FileInput({ className, onChange, disabled, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [name, setName] = useState('')
  return (
    <span className={cn('relative flex items-center gap-3 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-3 transition-colors hover:border-primary hover:bg-primary/10 focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/50', disabled && 'pointer-events-none opacity-50', className)}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Upload className="size-5" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{name || 'Choose a file'}</span>
        <span className="block text-xs text-muted-foreground">{name ? 'Click to pick another' : 'or drop it here'}</span>
      </span>
      <input {...props} type="file" disabled={disabled} className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => { setName(e.target.files?.[0]?.name ?? ''); onChange?.(e) }} />
    </span>
  )
}
