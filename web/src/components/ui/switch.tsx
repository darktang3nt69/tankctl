import { cn } from '@/lib/utils'

/** On/off as a track and knob, with the word beside it so state is not told by colour or position alone. */
export function Switch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="group flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-1 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:opacity-50">
      <span aria-hidden className="w-7 text-right text-muted-foreground">{checked ? 'On' : 'Off'}</span>
      <span aria-hidden className={cn('flex h-6 w-11 items-center rounded-full p-0.5 transition-colors', checked ? 'bg-primary' : 'bg-input')}>{/* the knob slides across */}
        <span className={cn('h-5 w-5 rounded-full bg-background shadow-sm transition-transform duration-200 ease-out', checked && 'translate-x-5')} />
      </span>
    </button>
  )
}
