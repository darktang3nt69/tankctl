"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import type { Drawer } from "@base-ui/react/drawer"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

// phones get a bottom drawer (Base UI, swipe down to close), fetched only there; wider screens a dialog that fades in (index.css)
const Ctx = React.createContext({ open: false, opener: { current: null } as React.RefObject<Element | null> })
/** Set inside a phone's dialog, by PhoneDialog. */
export const DrawerCtx = React.createContext<typeof Drawer | null>(null)

type RootProps = { open: boolean; onOpenChange: (open: boolean) => void; children?: React.ReactNode }
const WideDialog = (props: RootProps) => <DialogPrimitive.Root data-slot="dialog" {...props} />
const PhoneDialog = React.lazy(() => import("./phone-dialog").catch(() => ({ default: WideDialog })))      // out of reach: the wide one works too

function Dialog({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  children,
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const [phone] = React.useState(() => window.matchMedia?.("(max-width: 639px)").matches ?? false)
  const [own, setOwn] = React.useState(defaultOpen)
  const open = openProp ?? own
  const opener = React.useRef<Element | null>(null), was = React.useRef(false)
  if (open && !was.current) opener.current = document.activeElement      // read while rendering: once it is on the page the dialog has taken the focus
  was.current = open
  const change = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  const Root = phone ? PhoneDialog : WideDialog
  return (
    <Ctx.Provider value={{ open, opener }}>
      <React.Suspense fallback={null}><Root open={open} onOpenChange={change}>{children}</Root></React.Suspense>
    </Ctx.Provider>
  )
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay data-slot="dialog-overlay" className={cn("fixed inset-0 isolate z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs", className)} {...props} />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const { open, opener } = React.useContext(Ctx), Drawer = React.useContext(DrawerCtx)
  const shown = React.useRef(children)
  if (open) shown.current = children                 // the caller often clears what it asked about; keep the words while fading out
  const close = (
    <Button variant="ghost" className="absolute top-2 right-2" size="icon">
      <XIcon />
      <span className="sr-only">Close</span>
    </Button>
  )
  if (Drawer)
    return (
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end">
          <Drawer.Popup
            data-slot="drawer-content"
            className="max-h-[90dvh] w-full translate-y-(--drawer-swipe-movement-y) overflow-y-auto overscroll-contain rounded-t-3xl bg-popover p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm text-popover-foreground ring-1 ring-foreground/10 outline-none transition-transform duration-400 ease-drawer data-ending-style:translate-y-full data-ending-style:duration-200 data-starting-style:translate-y-full data-swiping:duration-0 motion-reduce:transition-none"
            {...(props as React.ComponentProps<typeof Drawer.Popup>)}
          >
            <div aria-hidden className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-muted-foreground/30" />
            <Drawer.Content className={cn("grid gap-4", className)}>
              {shown.current}
              {showCloseButton && <Drawer.Close data-slot="dialog-close" render={close} />}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    )
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-2xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 outline-none sm:max-w-sm",
          className
        )}
        onCloseAutoFocus={(e) => {                             // our dialogs have no Radix trigger, so Radix would drop the focus
          e.preventDefault()
          if (document.activeElement === document.body && opener.current instanceof HTMLElement) opener.current.focus()
        }} {...props}>
        {shown.current}
        {showCloseButton && <DialogPrimitive.Close data-slot="dialog-close" asChild>{close}</DialogPrimitive.Close>}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-2xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClose asChild>
          <Button variant="outline">Close</Button>
        </DialogClose>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  const Title = React.useContext(DrawerCtx)?.Title ?? DialogPrimitive.Title
  return (
    <Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  const Description = React.useContext(DrawerCtx)?.Description ?? DialogPrimitive.Description
  return (
    <Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
