import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Conn } from '@/lib/status'
import { StaleNote } from './StatusBadge'

const conn = (over: Partial<Conn>): Conn => ({ label: 'Online', tone: 'ok', reasons: [], stale: true, ...over })

it('says the data is old, with how old, instead of fading it', () => {
  render(<StaleNote conn={conn({})} lastSeen={Date.now() / 1000 - 180} />)
  expect(screen.getByText(/Old data: last update 3 min ago/)).toBeInTheDocument()
})
it('says nothing for fresh data, and leaves offline tanks to their own "last seen"', () => {
  const { container, rerender } = render(<StaleNote conn={conn({ stale: false })} lastSeen={1} />)
  expect(container).toBeEmptyDOMElement()
  rerender(<StaleNote conn={conn({ label: 'Offline' })} lastSeen={1} />); expect(container).toBeEmptyDOMElement()
})
