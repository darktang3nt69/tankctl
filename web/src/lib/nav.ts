// One level up the URL; the shell shows this on every page except the overview, so new pages get a back link for free.
export function backTarget(path: string): { to: string; label: string } | null {
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'alerts') || parts[0] === 'settings') return null     // in the tab bar and sidebar already; settings pages switch between each other
  if (parts[0] === 'tanks' && parts[2] === 'settings' && parts.length === 4) return { to: `/tanks/${parts[1]}`, label: 'Back' }       // sections of the tank's settings switch between each other
  let to = '/' + parts.slice(0, -1).join('/')
  if (to === '/tanks') to = '/'                // /tanks is not a page of its own
  return { to, label: to === '/' ? 'All tanks' : 'Back' }
}

const TITLES: [RegExp, string][] = [[/^\/$/, 'Overview'], [/^\/alerts$/, 'Alerts'], [/^\/alerts\/notifications$/, 'Notifications'], [/^\/settings(\/[^/]+)?$/, 'Settings'], [/^\/updates$/, 'Updates'], [/^\/tanks\/[^/]+$/, 'Tank'], [/^\/tanks\/[^/]+\/settings(\/[^/]+)?$/, "Tank's settings"], [/^\/tanks\/[^/]+\/history$/, 'History']]
export const titleFor = (path: string) => `${TITLES.find(([re]) => re.test(path.replace(/(.)\/$/, '$1')))?.[1] ?? 'Not found'} · TankCtl`

/** What counts as moving to another page. Sections of a settings page do not: its menu stays, only the section changes. */
export const pageKey = (path: string) => path.replace(/(\/settings)\/[^/]+\/?$/, '$1')
