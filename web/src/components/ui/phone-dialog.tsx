import { Drawer } from '@base-ui/react/drawer'
import type { ReactNode } from 'react'
import { DrawerCtx } from './dialog'

/** The phone's bottom drawer. A file of its own so wide screens never download it; dialog.tsx fetches it. */
export default function PhoneDialog({ children, ...props }: { open: boolean; onOpenChange: (open: boolean) => void; children?: ReactNode }) {
  return <Drawer.Root {...props}><DrawerCtx.Provider value={Drawer}>{children}</DrawerCtx.Provider></Drawer.Root>
}
