import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { SAVED } from '@/lib/live-provider'
import { Settings } from './Settings'

const api = vi.hoisted(() => ({
  settings: vi.fn(async () => ({ quiet: { enabled: false, start: '22:00', end: '07:00' }, remind_after_min: 10, retention_days: 0 })),
  about: vi.fn(async () => ({ version: '0.1.3', uptime_s: 7200, db_bytes: 2_097_152, tanks: 1, samples: 1234, oldest_sample: 1_700_000_000, backup: { latest: 'hub-20261215.db', at: Date.now() / 1000 - 3600, count: 3 } })),
  tanks: vi.fn(async () => ({ tanks: [{ id: 'tank1', name: 'Living room', address: 'http://192.168.2.147', status: 'online', last_seen: Date.now() / 1000, drift: null, state: { fw: '3.0.0', uptime_s: 90, time: { trusted: true }, config: { rev: 1, valid: true }, relays: {} } }] })),
  alerts: vi.fn(async () => ({ active: [] })),
  tokens: vi.fn(async () => ({ tokens: ['laptop'] })),
  addToken: vi.fn(async (name: string) => ({ name, token: 'hub_secret123' })),
  delToken: vi.fn(async () => ({})),
  changePassword: vi.fn(async () => ({})),
  saveSettings: vi.fn(async (b) => b),
  prune: vi.fn(async () => ({ deleted: 5 })),
  backups: vi.fn(async () => ({ backups: [{ name: 'hub-20261215.db', at: 1, bytes: 2048 }, { name: 'hub-20261214.db', at: 0, bytes: 2048 }] })),
  restoreNamed: vi.fn(async () => ({ tanks: 1 })), restoreFile: vi.fn(async () => ({ tanks: 1 })),
  firmware: vi.fn(async () => ({ firmware: [] })),
  logout: vi.fn(async () => ({})), logoutAll: vi.fn(async () => ({})), delTank: vi.fn(async () => ({})), reboot: vi.fn(async () => ({})), addTank: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api }))

const page = (section = '') => render(<QueryClientProvider client={new QueryClient()}><ThemeProvider attribute="class"><MemoryRouter initialEntries={[`/settings/${section}`]}><Routes><Route path="/settings/:section?" element={<Settings />} /></Routes></MemoryRouter></ThemeProvider></QueryClientProvider>)
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })) })

it('gives each section its own page', async () => {
  for (const [section, heading] of [['', 'Display'], ['tanks', 'Tanks'], ['alerts', 'Alert timing'], ['account', 'Account'], ['data', 'Data and backup'], ['about', 'About this hub']]) {
    const view = page(section)
    expect(await screen.findByRole('heading', { level: 2, name: heading })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
    view.unmount()
  }
})

it('will not send a password change that is wrong, and says why', async () => {
  page('account')
  const form = within(await screen.findByRole('form', { name: 'Change password' }))
  fireEvent.change(form.getByLabelText('Current password'), { target: { value: 'old-password' } })
  fireEvent.change(form.getByLabelText('New password'), { target: { value: 'abcdefgh' } })
  fireEvent.change(form.getByLabelText('Repeat new password'), { target: { value: 'abcdefgx' } })
  fireEvent.click(form.getByRole('button', { name: 'Change password' }))
  expect(await form.findByRole('alert')).toHaveTextContent('different'); expect(api.changePassword).not.toHaveBeenCalled()
  fireEvent.change(form.getByLabelText('Repeat new password'), { target: { value: 'abcdefgh' } })
  fireEvent.click(form.getByRole('button', { name: 'Change password' }))
  await waitFor(() => expect(api.changePassword).toHaveBeenCalledWith('old-password', 'abcdefgh'))
})

it('shows a new token once, and refuses a name that is taken', async () => {
  page('account')
  const name = await screen.findByLabelText('Name')
  fireEvent.change(name, { target: { value: 'laptop' } })
  expect(screen.getByRole('alert')).toHaveTextContent('exists already'); expect(screen.getByRole('button', { name: /Create token/ })).toBeDisabled()
  fireEvent.change(name, { target: { value: 'phone' } })
  fireEvent.click(screen.getByRole('button', { name: /Create token/ }))
  expect(await screen.findByLabelText('New token')).toHaveValue('hub_secret123')
  fireEvent.click(screen.getByRole('button', { name: 'I have copied it' }))
  expect(screen.queryByLabelText('New token')).not.toBeInTheDocument()
})

it('saves quiet hours only after a change', async () => {
  page('alerts')
  const save = (await screen.findAllByRole('button', { name: 'Save' }))[0]
  expect(save).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Quiet hours' }))
  expect(save).toBeEnabled(); fireEvent.click(save)
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({ quiet: { enabled: true, start: '22:00', end: '07:00' }, remind_after_min: 10 }))
})

it('asks before deleting old readings', async () => {
  page('data')
  fireEvent.click(await screen.findByRole('button', { name: /Delete now/ }))
  expect(api.prune).not.toHaveBeenCalled()
  const go = await screen.findByRole('button', { name: 'Yes, delete them' })
  expect(go).toBeDisabled()                                                   // needs the word typed first
  fireEvent.change(screen.getByLabelText(/Type delete/), { target: { value: 'delete' } }); fireEvent.click(go)
  await waitFor(() => expect(api.prune).toHaveBeenCalledWith(90))
})

it('asks before shortening how long readings are kept', async () => {
  page('data')
  fireEvent.change(await screen.findByLabelText(/How long to keep readings/), { target: { value: '30' } })
  expect(api.saveSettings).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, keep less' }))
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({ retention_days: 30 }))
})

it('keeps display choices in this browser', async () => {
  page()
  fireEvent.click(await screen.findByRole('radio', { name: '°F' }))
  expect(JSON.parse(localStorage.getItem('tankctl-prefs')!)).toMatchObject({ unit: 'F' })
})

it('restores a chosen backup only after a clear warning', async () => {
  page('data')
  fireEvent.change(await screen.findByLabelText("From the hub's own backups"), { target: { value: 'hub-20261214.db' } })
  fireEvent.click(screen.getByRole('button', { name: 'Restore this one' }))
  expect(api.restoreNamed).not.toHaveBeenCalled()
  expect(await screen.findByText(/saved first as/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Yes, restore it' }))
  await waitFor(() => expect(api.restoreNamed).toHaveBeenCalledWith('hub-20261214.db'))
})

it('restores from an uploaded file after confirming', async () => {
  page('data')
  const f = new File(['x'], 'mine.db')
  fireEvent.change(await screen.findByLabelText('From a file you downloaded'), { target: { files: [f] } })
  fireEvent.click(screen.getByRole('button', { name: 'Restore from this file' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Yes, restore it' }))
  await waitFor(() => expect(api.restoreFile).toHaveBeenCalledWith(f))
})

it('puts Backup before Restore', async () => {
  page('data')
  await screen.findByRole('heading', { name: 'Data and backup' })
  const h3 = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  expect(h3.indexOf('Backup')).toBeGreaterThan(-1); expect(h3.indexOf('Backup')).toBeLessThan(h3.indexOf('Restore'))
})

it('tells the browser the password form belongs to the signed-in user, and separates old from new', async () => {
  page('account')
  const form = within(await screen.findByRole('form', { name: 'Change password' }))
  expect(form.getByText('Confirm it is you')).toBeInTheDocument(); expect(form.getByText(/Choose a new password/)).toBeInTheDocument()
  expect(form.getByLabelText('Current password')).toHaveAttribute('autocomplete', 'current-password')
  expect(form.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password')
})

it('lets you restart a degraded tank but not an unreachable one', async () => {
  api.tanks.mockResolvedValueOnce({ tanks: [
    { id: 'a', name: 'Alpha', address: 'http://a', status: 'degraded', last_seen: Date.now() / 1000, drift: null, state: { time: { trusted: true }, config: { rev: 1, valid: true }, relays: {} } },
    { id: 'b', name: 'Beta', address: 'http://b', status: 'offline', last_seen: 1, drift: null } ] } as never)
  page('tanks')
  const buttons = await screen.findAllByRole('button', { name: /Restart device/ })
  expect(buttons[0]).toBeEnabled(); expect(buttons[1]).toBeDisabled()
})

it('makes you type the tank name before deleting its history', async () => {
  page('tanks')
  fireEvent.click(await screen.findByRole('button', { name: /^Remove$/ }))
  const del = await screen.findByRole('button', { name: 'Remove and delete its history' })
  expect(del).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/To also delete its history/), { target: { value: 'Living room' } })
  fireEvent.click(del); await waitFor(() => expect(api.delTank).toHaveBeenCalledWith('tank1', true))
})

it('links to every section page and marks the one you are on', async () => {
  page('tanks'); const nav = await screen.findByRole('navigation', { name: 'Sections' })
  const links = within(nav).getAllByRole('link')
  expect(links.map((a) => a.getAttribute('href'))).toEqual(['/settings/display', '/settings/tanks', '/updates', '/settings/alerts', '/settings/account', '/settings/data', '/settings/about'])
  expect(within(nav).getByRole('link', { name: 'Tanks' })).toHaveAttribute('aria-current', 'page')
})

it('signs out this browser from Account, and forgets the tanks it had saved', async () => {
  localStorage.setItem(SAVED, '{}'); localStorage.setItem('tankctl-saved:config:t1', '{}'); localStorage.setItem('tankctl-prefs', '{}')
  page('account')
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(api.logout).toHaveBeenCalled())
  await waitFor(() => expect(localStorage.getItem(SAVED)).toBeNull()); expect(localStorage.getItem('tankctl-saved:config:t1')).toBeNull(); expect(localStorage.getItem('tankctl-prefs')).toBe('{}'); expect(api.logoutAll).not.toHaveBeenCalled()
})
