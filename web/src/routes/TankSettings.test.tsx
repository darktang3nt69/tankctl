import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/ui/sonner'
import { TankSettings } from './TankSettings'

const Q = { enabled: false, start: '22:00', end: '07:00' }
const view = (overrides = {}, effective = {}) => ({
  global: { quiet: Q, remind_after_min: 10, retention_days: 0 },
  overrides, snooze_until: 0,
  effective: { quiet: Q, remind_after_min: 10, retention_days: 0, notify_targets: null, snooze_until: 0, ...effective },
})
const globalTemp = { id: 1, name: 'Water temperature', type: 'temp_range', severity: 'warning', enabled: true, params: { min_c: 20, max_c: 30 }, tank_id: null }
const api = vi.hoisted(() => ({
  config: vi.fn(async () => ({ intent: { rev: 3, doc: { device: { tz: 'IST-5:30' }, relays: [{ name: 'light', kind: 'light', gpio: 26, default_state: 'off', ceiling_s: 57600, mode: 'auto', schedule: { windows: [{ on: '09:00', off: '21:00', days: 127 }] } }] } }, device_rev: 3, drift: null })),
  care: vi.fn(async () => ({ feed: { relays: [], minutes: 10 }, maintenance: { relays: [], minutes: 60, schedule: null }, active: null })),
  alerts: vi.fn(async () => ({ active: [] })), tankSettings: vi.fn(), saveTankSettings: vi.fn(async (_id: string, b: object) => b),
  rules: vi.fn(), patchRule: vi.fn(async () => ({})), addRule: vi.fn(async () => ({ id: 9 })), delRule: vi.fn(async () => ({})),
  targets: vi.fn(async () => ({ targets: [{ id: 1, name: 'Phone', kind: 'ntfy', config: { topic: 'x' } }, { id: 2, name: 'Discord', kind: 'discord', config: {} }] })),
  tanks: vi.fn(async () => ({ tanks: [{ id: 't1', name: 'Pond', address: 'http://x', status: 'online', last_seen: 1, drift: null, state: null }] })),
}))
vi.mock('@/lib/api', () => ({ api }))

const page = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/tanks/t1/settings']}><Routes><Route path="/tanks/:id/settings" element={<TankSettings />} /></Routes></MemoryRouter></QueryClientProvider>)
const row = async (title: string) => within((await screen.findByRole('heading', { level: 3, name: title })).closest('li') as HTMLElement)
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear()
  api.tankSettings.mockResolvedValue(view()); api.rules.mockResolvedValue({ rules: [globalTemp] })
})

it('names the tank, and only marks what is this tank\u2019s own', async () => {
  page()
  expect(await screen.findByRole('heading', { level: 1, name: "Pond's settings" })).toBeInTheDocument()
  for (const t of ['Water temperature', 'Quiet hours', 'Remind again', 'Send alerts to', 'Pause alerts', 'Keep readings']) await row(t)
  expect(screen.queryByText('Custom')).not.toBeInTheDocument(); expect(screen.queryByText('Global')).not.toBeInTheDocument()
  expect((await row('Water temperature')).getByText('20–30 °C · alerts after 30 s')).toBeInTheDocument()
})

it('keeps the page short: limit editors open on demand, and Save shows only after a change', async () => {
  page()
  const r = await row('Water temperature')
  expect(r.queryByLabelText(/Alert above/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  fireEvent.click(r.getByRole('button', { name: 'Edit limits for Water temperature' }))
  expect(r.getByLabelText(/Alert above/)).toBeInTheDocument()
})

it('turns a limit into this tank\u2019s own rule, starting from the global values', async () => {
  page()
  const r = await row('Water temperature')
  fireEvent.click(r.getByRole('button', { name: 'Edit limits for Water temperature' }))
  fireEvent.change(r.getByLabelText(/Alert above/), { target: { value: '32' } })
  fireEvent.click(r.getByRole('button', { name: 'Save limits' }))
  await waitFor(() => expect(api.addRule).toHaveBeenCalledWith(expect.objectContaining({ type: 'temp_range', tank_id: 't1', name: 'Water temperature', severity: 'warning', params: expect.objectContaining({ min_c: 20, max_c: 32 }) })))
  expect(api.patchRule).not.toHaveBeenCalled()
})

it('edits the tank\u2019s own rule when it already has one, and Use global removes it', async () => {
  api.rules.mockResolvedValue({ rules: [globalTemp, { ...globalTemp, id: 5, tank_id: 't1', params: { min_c: 22, max_c: 26 } }] })
  page()
  const r = await row('Water temperature')
  expect(r.getByText('Custom')).toBeInTheDocument()
  fireEvent.click(r.getByRole('button', { name: 'Edit limits for Water temperature' })); expect(r.getByLabelText(/Alert above/)).toHaveValue(26)
  fireEvent.change(r.getByLabelText(/Alert above/), { target: { value: '27' } }); fireEvent.click(r.getByRole('button', { name: 'Save limits' }))
  await waitFor(() => expect(api.patchRule).toHaveBeenCalledWith(5, expect.objectContaining({ params: expect.objectContaining({ max_c: 27 }) })))
  fireEvent.click(r.getByRole('button', { name: /Use the global setting for Water temperature/ }))
  await waitFor(() => expect(api.delRule).toHaveBeenCalledWith(5))
})

it('switching an alert off for one tank makes a switched-off rule for it only', async () => {
  page()
  fireEvent.click((await row('Water temperature')).getByRole('switch', { name: 'Water temperature' }))
  await waitFor(() => expect(api.addRule).toHaveBeenCalledWith(expect.objectContaining({ tank_id: 't1', type: 'temp_range', enabled: false })))
})

it('quiet hours: custom times are saved, and Use global puts them back', async () => {
  const first = page()
  let r = await row('Quiet hours')
  fireEvent.click(r.getByRole('switch', { name: 'Quiet hours' })); fireEvent.change(r.getByLabelText('From'), { target: { value: '23:30' } })
  fireEvent.click(r.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { quiet: { enabled: true, start: '23:30', end: '07:00' } }))
  api.tankSettings.mockResolvedValue(view({ quiet: { enabled: true, start: '23:30', end: '07:00' } }, { quiet: { enabled: true, start: '23:30', end: '07:00' } }))
  first.unmount(); page(); r = await row('Quiet hours'); await screen.findByText('Custom')
  fireEvent.click(r.getByRole('button', { name: /Use the global setting for Quiet hours/ }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { quiet: null }))
})

it('will not save quiet hours that start and end together', async () => {
  page(); const r = await row('Quiet hours')
  fireEvent.click(r.getByRole('switch', { name: 'Quiet hours' })); fireEvent.change(r.getByLabelText('From'), { target: { value: '07:00' } })
  expect(r.getByRole('alert')).toHaveTextContent('cannot be the same'); expect(r.getByRole('button', { name: 'Save' })).toBeDisabled()
})

it('reminder interval and retention save at once', async () => {
  page()
  fireEvent.change((await row('Remind again')).getByRole('combobox'), { target: { value: '60' } })
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { remind_after_min: 60 }))
  fireEvent.change((await row('Keep readings')).getByRole('combobox'), { target: { value: '90' } })
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { retention_days: 90 }))
})

it('sends this tank\u2019s alerts only where chosen', async () => {
  page(); const r = await row('Send alerts to')
  fireEvent.click(r.getByRole('radio', { name: 'Only these' })); fireEvent.click(r.getByRole('checkbox', { name: 'Discord' })); fireEvent.click(r.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { notify_targets: [2] }))
})

it('says plainly when nothing is chosen, because the tank would then be silent', async () => {
  page(); const r = await row('Send alerts to')
  fireEvent.click(r.getByRole('radio', { name: 'Only these' }))
  expect(r.getByRole('alert')).toHaveTextContent('no one')
})

it('going back to all destinations clears the choice', async () => {
  api.tankSettings.mockResolvedValue(view({ notify_targets: [2] }, { notify_targets: [2] })); page()
  const r = await row('Send alerts to'); expect(r.getByRole('radio', { name: 'Only these' })).toBeChecked()
  fireEvent.click(r.getByRole('radio', { name: 'All destinations' })); fireEvent.click(r.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { notify_targets: null }))
})

it('pauses alerts for a set time, and shows when it ends with a way to cancel', async () => {
  const first = page(); fireEvent.click((await row('Pause alerts')).getByRole('button', { name: '8 hours' }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { snooze_hours: 8 }))
  api.tankSettings.mockResolvedValue({ ...view({ snooze_until: Date.now() / 1000 + 3600 }, { snooze_until: Date.now() / 1000 + 3600 }), snooze_until: Date.now() / 1000 + 3600 })
  first.unmount(); page(); const r = await row('Pause alerts'); await screen.findByText(/Paused until/)
  expect(r.getByText(/Paused until/)).toBeInTheDocument()
  fireEvent.click(r.getByRole('button', { name: 'Cancel the pause' }))
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { snooze_hours: 0 }))
})

const at = (path: string) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><Routes><Route path="/tanks/:id/settings/:section?" element={<TankSettings />} /></Routes></MemoryRouter></QueryClientProvider>)

it('has Alerts, Schedule and Pins sections, and starts on Alerts', async () => {
  at('/tanks/t1/settings')
  const nav = within(await screen.findByRole('navigation', { name: 'Sections' }))
  expect(nav.getAllByRole('link')).toHaveLength(4)
  expect(nav.getByRole('link', { name: /^Alerts/ })).toHaveAttribute('aria-current', 'page')
  expect(await screen.findByRole('heading', { name: 'When and where' })).toBeInTheDocument()
})

it('Schedule shows the times and Pins the wiring, each on its own page', async () => {
  at('/tanks/t1/settings/schedule')
  expect(await screen.findByLabelText('Light window 1 on')).toBeInTheDocument()
  expect(screen.queryByLabelText('Light output pin')).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'When and where' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: /^Pins/ }))
  expect(await screen.findByLabelText('Light output pin')).toBeInTheDocument()
  expect(screen.queryByLabelText('Light window 1 on')).not.toBeInTheDocument()
})

it('the section list says what is in each one, and the subtitle fits the section', async () => {
  at('/tanks/t1/settings')
  const nav = within(await screen.findByRole('navigation', { name: 'Sections' }))
  expect(await nav.findByRole('link', { name: /^Alerts.*Nothing changed/ })).toBeInTheDocument()
  expect(await nav.findByRole('link', { name: /^Schedule.*Light 09:00.21:00/ })).toBeInTheDocument()
  expect(await nav.findByRole('link', { name: /^Pins.*GPIO 26/ })).toBeInTheDocument()
  expect(screen.getByText(/applies to this tank only/)).toBeInTheDocument()
  fireEvent.click(nav.getByRole('link', { name: /^Pins/ }))
  expect(await screen.findByText(/saved to the tank itself/i)).toBeInTheDocument()
  expect(screen.queryByText(/applies to this tank only/)).not.toBeInTheDocument()
  expect(screen.getByText(/power the tank off/i)).toBeInTheDocument()
})

it('Care is its own section: feeding and maintenance, not mixed into Schedule', async () => {
  at('/tanks/t1/settings/schedule')
  await screen.findByLabelText('Light window 1 on')
  expect(screen.queryByRole('button', { name: 'Save feed and maintenance' })).not.toBeInTheDocument()
  expect(screen.getByText(/UTC\+05:30/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: /^Care/ }))
  expect(await screen.findByRole('button', { name: 'Save feed and maintenance' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Light window 1 on')).not.toBeInTheDocument()
  expect(screen.getByText(/saved on the hub/i)).toBeInTheDocument()
  expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: /^Care.*No automatic feeding/ })).toBeInTheDocument()
})

it('says what changed, and for which tank, instead of only "Saved"', async () => {
  render(<Toaster />); page()
  fireEvent.change((await row('Remind again')).getByRole('combobox'), { target: { value: '60' } })
  expect(await screen.findByText('Reminders every 1 hour')).toBeInTheDocument()
  expect(screen.getByText('Pond: repeated while an alert stays open.')).toBeInTheDocument()
  fireEvent.click((await row('Water temperature')).getByRole('switch', { name: 'Water temperature' }))
  expect(await screen.findByText('Alert off: Water temperature')).toBeInTheDocument()
})

it('Custom goes away when the alert is switched back to what the global one says', async () => {
  api.rules.mockResolvedValue({ rules: [globalTemp, { ...globalTemp, id: 5, tank_id: 't1', enabled: false }] })
  render(<Toaster />); page()
  const r = await row('Water temperature')
  expect(r.getByText('Custom')).toBeInTheDocument()
  fireEvent.click(r.getByRole('switch', { name: 'Water temperature' }))
  await waitFor(() => expect(api.delRule).toHaveBeenCalledWith(5))
  expect(api.patchRule).not.toHaveBeenCalled()
  expect(await screen.findByText(/Same as the global setting again/)).toBeInTheDocument()
})

it('but stays when its limits still differ, and goes when they are set back', async () => {
  api.rules.mockResolvedValue({ rules: [globalTemp, { ...globalTemp, id: 5, tank_id: 't1', enabled: false, params: { min_c: 22, max_c: 30 } }] })
  const first = page()
  fireEvent.click((await row('Water temperature')).getByRole('switch', { name: 'Water temperature' }))
  await waitFor(() => expect(api.patchRule).toHaveBeenCalledWith(5, { enabled: true }))
  expect(api.delRule).not.toHaveBeenCalled()
  api.rules.mockResolvedValue({ rules: [globalTemp, { ...globalTemp, id: 5, tank_id: 't1', params: { min_c: 22, max_c: 30 } }] })
  first.unmount(); page(); const r = await row('Water temperature')
  fireEvent.click(r.getByRole('button', { name: 'Edit limits for Water temperature' }))
  fireEvent.change(r.getByLabelText(/Alert below/), { target: { value: '20' } }); fireEvent.click(r.getByRole('button', { name: 'Save limits' }))
  await waitFor(() => expect(api.delRule).toHaveBeenCalledWith(5))
})

it('the other settings clear their own value the same way', async () => {
  api.tankSettings.mockResolvedValue(view({ remind_after_min: 60 }, { remind_after_min: 60 })); page()
  fireEvent.change((await row('Remind again')).getByRole('combobox'), { target: { value: '10' } })
  await waitFor(() => expect(api.saveTankSettings).toHaveBeenCalledWith('t1', { remind_after_min: null }))
})

it('an alert that is off looks off and says what you will miss', async () => {
  api.rules.mockResolvedValue({ rules: [{ ...globalTemp, enabled: false }] }); page()
  expect((await row('Water temperature')).getByText('Off: no warning if the water is too cold or too warm.')).toBeInTheDocument()
})
