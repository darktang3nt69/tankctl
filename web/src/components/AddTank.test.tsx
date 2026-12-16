import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AddTank } from './AddTank'

vi.mock('@/lib/api', () => ({ api: { addTank: vi.fn() } }))

it('has no password field, so the browser does not offer saved logins in it', () => {
  const { baseElement } = render(<QueryClientProvider client={new QueryClient()}><AddTank open onClose={() => {}} /></QueryClientProvider>)
  expect(baseElement.querySelector('input[type=password]')).toBeNull()
  const token = screen.getByLabelText('Device token')
  expect(token).toHaveAttribute('autocomplete', 'off'); expect(token.className).toContain('text-security')
})
