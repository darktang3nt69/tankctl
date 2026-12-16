import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Login } from './Login'

it('can show the password to check a typo, then hide it again', () => {
  render(<QueryClientProvider client={new QueryClient()}><Login /></QueryClientProvider>)
  const box = screen.getByLabelText('Admin password')
  expect(box).toHaveAttribute('type', 'password')
  fireEvent.click(screen.getByRole('button', { name: 'Show password' }))
  expect(box).toHaveAttribute('type', 'text')
  fireEvent.click(screen.getByRole('button', { name: 'Hide password' }))
  expect(box).toHaveAttribute('type', 'password')
})

it('after an expiry, covers the page as a modal and says why, instead of replacing it', () => {
  render(<QueryClientProvider client={new QueryClient()}><Login expired /></QueryClientProvider>)
  expect(screen.getByRole('dialog', { name: 'Session ended' })).toBeInTheDocument()
  expect(screen.getByText(/what you were doing is still here/)).toBeInTheDocument()
})
