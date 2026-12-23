import { Tooltip } from 'radix-ui'
import type { ReactElement } from 'react'

/** The name of an icon-only menu entry, beside it. Fetched only when the menu is folded. */
export default function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip.Provider delayDuration={100}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal><Tooltip.Content data-slot="popover" side="right" sideOffset={8} className="z-50 rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background">{label}<Tooltip.Arrow className="fill-foreground" /></Tooltip.Content></Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
