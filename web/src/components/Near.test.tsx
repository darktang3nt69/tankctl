import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

let tell: (e: { target: Element; isIntersecting: boolean }[]) => void
vi.stubGlobal('IntersectionObserver', class { constructor(cb: typeof tell) { tell = cb } observe() {} unobserve() {} })
const { Near } = await import('./Near')
afterEach(cleanup)
const move = (el: Element, isIntersecting: boolean) => act(async () => tell([{ target: el, isIntersecting }]))

it('builds an entry only near the screen, and takes it away again', async () => {
  const { container } = render(<Near height={300} stand="Pond">{() => <button>Feed Pond</button>}</Near>)
  const li = container.querySelector('li')!
  expect(li).toHaveTextContent('Pond'); expect(li.style.minHeight).toBe('300px'); expect(screen.queryByRole('button')).toBeNull()
  await move(li, true); expect(screen.getByRole('button')).toBeInTheDocument(); expect(li.style.minHeight).toBe('')
  await move(li, false); expect(screen.queryByRole('button')).toBeNull()
})
it('never takes away what has the focus, or an entry that must stay', async () => {
  const { container } = render(<><Near first height={1}>{() => <button>A</button>}</Near><Near first keep height={1}>{() => <button>B</button>}</Near></>)
  const [a, b] = container.querySelectorAll('li')
  screen.getByText('A').focus(); await move(a, false); await move(b, false)
  expect(screen.getByText('A')).toBeInTheDocument(); expect(screen.getByText('B')).toBeInTheDocument()
})
