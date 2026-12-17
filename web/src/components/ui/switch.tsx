import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

/** On/off as a track and knob, with the word beside it so state is not told by colour or position alone. */
export function Switch({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <motion.button whileTap="tap" type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-1 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:opacity-50">
      <span aria-hidden className="w-7 text-right text-muted-foreground">{checked ? 'On' : 'Off'}</span>
      <span aria-hidden className={cn('flex h-6 w-11 items-center rounded-full p-0.5 transition-colors', checked ? 'justify-end bg-primary' : 'justify-start bg-input')}>{/* Animate UI's switch motion: the knob springs across and stretches while pressed */}
        <motion.span layout variants={{ tap: { width: 24 } }} transition={{ type: 'spring', stiffness: 300, damping: 25 }} className="h-5 w-5 rounded-full bg-background shadow-sm" />
      </span>
    </motion.button>
  )
}
