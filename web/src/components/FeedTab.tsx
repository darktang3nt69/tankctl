/** The raised Feed button in the phone's tab bar. It always asks which tank: a stray tap must not drop food. */
import { Fish } from 'lucide-react'
import { useState } from 'react'
import { CareBar } from '@/components/CareBar'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { TankView } from '@/lib/status'

export function FeedTab({ tanks }: { tanks: TankView[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="group/feed flex min-h-14 min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-1 pb-1.5 text-xs font-medium text-muted-foreground outline-none press">
        <span className="feed-raised grid size-12 place-items-center rounded-full bg-primary text-primary-foreground ring-4 ring-background group-focus-visible/feed:ring-ring"><Fish className="size-6" aria-hidden /></span>Feed
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Feed now</DialogTitle><DialogDescription>Pick the tank to feed.</DialogDescription></DialogHeader>
          <ul className="flex flex-col gap-4">
            {tanks.map((t) => (
              <li key={t.id} aria-label={t.name} className="flex flex-col gap-1.5">
                <p className="text-base font-semibold">{t.name}</p>
                <CareBar id={t.id} disabled={t.status !== 'online' && t.status !== 'degraded'} compact />
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}
