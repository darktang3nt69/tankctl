import { Info } from 'lucide-react'
import { Popover } from 'radix-ui'
import type { ReactNode } from 'react'

/** A small (i) that opens an explanation when pressed: unlike a title, it works by touch and keyboard. */
export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={label} className="press grid size-11 shrink-0 sm:size-9 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60 data-[state=open]:text-primary"><Info className="size-4" aria-hidden /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content data-slot="popover" side="top" sideOffset={4} collisionPadding={12} className="z-50 max-w-64 rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/15 outline-none">{children}<Popover.Arrow className="fill-popover" /></Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
