import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { checkVersion } from './new-version'

const toast = vi.hoisted(() => ({ info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const page = (js: string) => `<!doctype html><script type="module" crossorigin src="/assets/${js}"></script>`
const hub = (html: string, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, text: async () => html })))
beforeEach(() => { vi.clearAllMocks(); const s = document.createElement('script'); s.type = 'module'; s.setAttribute('src', '/assets/index-OLD.js'); document.head.append(s) })
afterEach(() => { document.head.innerHTML = ''; vi.unstubAllGlobals() })

it('offers a reload when the hub has a newer app than this page', async () => {
  hub(page('index-NEW.js')); await checkVersion()
  expect(toast.info).toHaveBeenCalledWith('TankCtl was updated', expect.objectContaining({ duration: Infinity, action: expect.objectContaining({ label: 'Reload' }) }))
})
it('says nothing when the page is current', async () => { hub(page('index-OLD.js')); await checkVersion(); expect(toast.info).not.toHaveBeenCalled() })
it('says nothing when the hub cannot be asked, or answers with something else', async () => {
  hub('', false); await checkVersion(); hub('<html>Bad gateway</html>'); await checkVersion()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') })); await checkVersion()
  expect(toast.info).not.toHaveBeenCalled()
})
