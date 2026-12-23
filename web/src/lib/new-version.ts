import { toast } from 'sonner'

const APP = /\/assets\/index-[\w-]+\.js/
/** A deploy restarts the hub, so this runs on every connect: a page opened before the deploy is still the old app until it is reloaded. */
export async function checkVersion() {
  const mine = document.querySelector('script[type=module][src*="/assets/index-"]')?.getAttribute('src')
  if (!mine) return                                                                   // the dev server
  const theirs = await fetch('/', { cache: 'no-store' }).then(async (r) => (r.ok ? APP.exec(await r.text())?.[0] : undefined), () => undefined)
  // asked, not done for you: a reload would drop anything typed but not saved
  if (theirs && theirs !== mine) toast.info('TankCtl was updated', { id: 'new-version', duration: Infinity, description: 'This page is still the old version. Reload to get the new one.', action: { label: 'Reload', onClick: () => location.reload() } })
}
