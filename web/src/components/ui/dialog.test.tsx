import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from './dialog'

const view = (phone: boolean) => {
  vi.stubGlobal('matchMedia', () => ({ matches: phone }))
  render(<Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Edit tank</DialogTitle></DialogContent></Dialog>)
  return screen.findByRole('dialog', { name: 'Edit tank' }).then((d) => d.dataset.slot)
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('is a bottom drawer on a phone', async () => {
  await import('./phone-dialog')                       // fetched on demand: have it ready, so a busy computer does not fail the wait
  expect(await view(true)).toBe('drawer-content')
})
it('is a centred dialog on a wide screen', async () => expect(await view(false)).toBe('dialog-content'))

it('gives focus back to the button that opened it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const Page = () => { const [open, setOpen] = useState(false); return <><button onClick={() => setOpen(true)}>Edit</button><Dialog open={open} onOpenChange={setOpen}><DialogContent aria-describedby={undefined}><DialogTitle>Edit tank</DialogTitle></DialogContent></Dialog></> }
  render(<Page />)
  const edit = screen.getByRole('button', { name: 'Edit' })
  edit.focus(); fireEvent.click(edit)
  const dialog = await screen.findByRole('dialog')
  await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 })
  await waitFor(() => expect(edit).toHaveFocus())
})

it('keeps its words while it fades out', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  // Radix waits for a running animation before it removes the dialog; jsdom has none, so give it one that changes with the state
  const real = window.getComputedStyle
  vi.stubGlobal('getComputedStyle', (el: Element) => new Proxy(real(el), { get: (t, k) => (k === 'animationName' ? (el.getAttribute('data-state') === 'closed' ? 'vanish' : 'appear') : Reflect.get(t, k)) }))
  const Ask = ({ name }: { name: string | null }) => <Dialog open={!!name}><DialogContent aria-describedby={undefined}><DialogTitle>Turn {name} off?</DialogTitle></DialogContent></Dialog>
  const { rerender } = render(<Ask name="pump" />)
  rerender(<Ask name={null} />)
  expect(screen.getByText('Turn pump off?')).toBeInTheDocument()
})
