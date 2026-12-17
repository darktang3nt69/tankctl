import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogTitle } from './dialog'

const view = (phone: boolean) => {
  vi.stubGlobal('matchMedia', () => ({ matches: phone }))
  render(<Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Edit tank</DialogTitle></DialogContent></Dialog>)
  return screen.getByRole('dialog', { name: 'Edit tank' }).dataset.slot
}
afterEach(() => vi.unstubAllGlobals())

it('is a bottom drawer on a phone', () => expect(view(true)).toBe('drawer-content'))
it('is a centred dialog on a wide screen', () => expect(view(false)).toBe('dialog-content'))
