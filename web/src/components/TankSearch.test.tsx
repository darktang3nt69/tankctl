import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { TankSearch } from './TankSearch'

const tank = (id: string, name: string) => ({ id, name, status: 'online', last_seen: 1, drift: null, state: null })
vi.mock('@/lib/live-provider', () => ({ useTanks: () => ({ data: { a: tank('a', 'Pond'), b: tank('b', 'Reef'), c: tank('c', 'Reef two') } }) }))
afterEach(cleanup)
const At = () => <p>at {useLocation().pathname}</p>
const page = () => render(<MemoryRouter><input aria-label="other" /><TankSearch /><At /></MemoryRouter>)

it('opens with the / key, but not while typing somewhere else', () => {
  page()
  fireEvent.keyDown(screen.getByLabelText('other'), { key: '/' }); expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.keyDown(document.body, { key: '/' }); expect(screen.getByRole('dialog')).toBeInTheDocument()
})
it('goes to the tank picked with the arrow keys', () => {
  page(); fireEvent.click(screen.getByRole('button', { name: 'Search tanks' }))
  const box = screen.getByRole('combobox'); fireEvent.change(box, { target: { value: 'reef' } })
  expect(screen.getAllByRole('option')).toHaveLength(2)
  Element.prototype.scrollIntoView = vi.fn()
  fireEvent.keyDown(box, { key: 'ArrowDown' }); fireEvent.keyDown(box, { key: 'Enter' })
  expect(screen.getByText('at /tanks/c')).toBeInTheDocument(); expect(screen.queryByRole('dialog')).toBeNull()
})
it('says so when nothing matches', () => {
  page(); fireEvent.click(screen.getByRole('button', { name: 'Search tanks' }))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'shark' } })
  expect(screen.getByText('No tank matches.')).toBeInTheDocument()
})
