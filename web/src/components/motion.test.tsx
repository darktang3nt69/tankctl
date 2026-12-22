import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Motion, Pill, Reveal } from './motion'
import { Hint } from './ui/hint'
import { fade } from '@/lib/fade'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.documentElement.classList.remove('calm') })

it('what is hidden really leaves the page, with or without the animation file', async () => {
  const view = (show: boolean) => <Reveal show={show}><p>Limits</p></Reveal>
  const bare = render(view(true)); expect(screen.getByText('Limits')).toBeInTheDocument()
  bare.rerender(view(false)); await waitFor(() => expect(screen.queryByText('Limits')).toBeNull()); bare.unmount()
  const full = render(<Motion>{view(true)}</Motion>); await new Promise((r) => setTimeout(r, 50))
  full.rerender(<Motion>{view(false)}</Motion>); await waitFor(() => expect(screen.queryByText('Limits')).toBeNull())
})
it('the highlight is decoration only', () => {
  const { container } = render(<Pill group="g" />)
  expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
})
it('a hint opens on a press, so it works on a phone too', async () => {
  render(<Hint label="About auto-off">Switches it off after this long.</Hint>)
  expect(screen.queryByText(/Switches it off/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'About auto-off' }))
  expect(await screen.findByText(/Switches it off/)).toBeInTheDocument()
})
it('the theme fade always makes the change, and stays out of the way when motion is off', () => {
  const change = vi.fn(), start = vi.fn((f: () => void) => f())
  fade(change); expect(change).toHaveBeenCalledTimes(1)                    // a browser without view transitions
  Object.assign(document, { startViewTransition: start }); vi.stubGlobal('matchMedia', () => ({ matches: false }))
  fade(change); expect([change.mock.calls.length, start.mock.calls.length]).toEqual([2, 1])
  document.documentElement.classList.add('calm')
  fade(change); expect([change.mock.calls.length, start.mock.calls.length]).toEqual([3, 1])
  Reflect.deleteProperty(document, 'startViewTransition')
})
