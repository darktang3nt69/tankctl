import { render, screen } from '@testing-library/react'
import { lazy, Suspense } from 'react'
import { expect, it, vi } from 'vitest'
import { PageError } from './PageError'

it('says so when a page cannot be fetched, instead of a blank screen', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Gone = lazy(() => Promise.reject(new Error('Failed to fetch dynamically imported module')))
  render(<PageError><Suspense fallback={null}><Gone /></Suspense></PageError>)
  expect(await screen.findByRole('alert')).toHaveTextContent('This page could not be opened')
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
})
