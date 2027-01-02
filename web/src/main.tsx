import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Bell, Cpu, Fish, PanelLeftClose, PanelLeftOpen, Send, Settings as Gear, Waves } from 'lucide-react'
import { ThemeProvider, useTheme } from 'next-themes'
import { lazy, StrictMode, Suspense, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { FeedTab } from '@/components/FeedTab'
import { Motion, Pill } from '@/components/motion'
import { PageError } from '@/components/PageError'
import { Near } from '@/components/Near'
import { PendingTanks } from '@/components/PendingTanks'
import { TankSearch } from '@/components/TankSearch'
import * as m from 'motion/react-m'
import { BackLink, LiveDot, Loading, ThemeToggle } from '@/components/bits'
import { Toaster } from '@/components/ui/sonner'
import { ApiError, api } from '@/lib/api'
import { named, savedTanks, LiveProvider, useLiveStatus, useTanks, type Tanks } from '@/lib/live-provider'
import { backTarget, pageKey, titleFor } from '@/lib/nav'
import { ago } from '@/lib/status'
import { makeQueryClient } from '@/lib/query'
import { cn } from '@/lib/utils'
import { Alerts } from './routes/Alerts'
import { Dashboard } from './routes/Dashboard'
import { Login } from './routes/Login'
import { Tank } from './routes/Tank'
import './index.css'

// the overview, a tank and its alerts come at once; the rest follows a moment later, or when first opened
const pages = {
  Notifications: () => import('./routes/Notifications').then((m) => ({ default: m.Notifications })),
  History: () => import('./routes/History').then((m) => ({ default: m.History })),
  Settings: () => import('./routes/Settings').then((m) => ({ default: m.Settings })),
  Updates: () => import('./routes/Updates').then((m) => ({ default: m.Updates })),
  TankSettings: () => import('./routes/TankSettings').then((m) => ({ default: m.TankSettings })),
}
const Notifications = lazy(pages.Notifications), History = lazy(pages.History), Settings = lazy(pages.Settings), Updates = lazy(pages.Updates), TankSettings = lazy(pages.TankSettings)
setTimeout(() => Object.values(pages).forEach((load) => load().catch(() => {})), 3000)      // so they open at once, also after the hub is updated or drops out

const qc = makeQueryClient()
/** Not a refusal by the hub, and there is something saved to show. */
const unreachable = (e: unknown) => !(e instanceof ApiError && e.status < 500) && !!savedTanks()

const NAV = [['/', 'Overview', Fish], ['/alerts', 'Alerts', Bell], ['/alerts/notifications', 'Notifications', Send], ['/updates', 'Updates', Cpu], ['/settings', 'Settings', Gear]] as const

const FOLDED = 'tankctl-nav-folded'
const Tip = lazy(() => import('@/components/ui/tip').catch(() => ({ default: ({ children }: { label: string; children: ReactElement }) => children })))

/** How many alerts are firing, on the menu's Alerts entry. */
const firingIn = (tanks: Tanks) => Object.values(tanks).reduce((sum, t) => sum + (t.alerts?.length ?? 0), 0)
const useFiring = () => useTanks(firingIn).data ?? 0
const heardIn = (tanks: Tanks) => Object.values(tanks).reduce((last, t) => Math.max(last, t.last_seen ?? 0), 0)
const reachable = (tanks: Tanks) => Object.values(tanks).map(({ id, name, status }) => ({ id, name, status }))
const Count = ({ n, className }: { n: number; className?: string }) => n > 0 && <span key={n} className={cn('pop grid h-5 min-w-5 place-items-center rounded-full bg-destructive px-1 text-xs font-semibold text-background', className)}>{n}<span className="sr-only"> active</span></span>

const wide = matchMedia('(min-width: 1024px)')             // Tailwind's lg
const useWide = () => useSyncExternalStore((changed) => { wide.addEventListener('change', changed); return () => wide.removeEventListener('change', changed) }, () => wide.matches)

/** Wide screens only; the tab bar covers phones and tablets. Folded, it is icons with names on hover. */
function Sidebar() {
  const { pathname } = useLocation()
  const tanks = useDeferredValue(useTanks(named).data, []) ?? []
  const firing = useFiring()
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED) === '1')
  const item = 'relative flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-3 text-sm font-medium outline-none press focus-visible:ring-3 focus-visible:ring-ring/60'
  const tipped = (label: string, entry: ReactElement) => (folded ? <Suspense key={label} fallback={entry}><Tip label={label}>{entry}</Tip></Suspense> : entry)
  const at = (to: string) => pathname === to || (to === '/settings' && pathname.startsWith('/settings/'))
  const link = (to: string, label: string, Icon: typeof Bell) => tipped(label, (
    <Link key={to} to={to} aria-current={at(to) ? 'page' : undefined} className={cn(item, 'isolate', at(to) ? 'text-foreground [&_svg]:text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
      {at(to) && <Pill group="menu" className="bg-primary/12 before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-full before:bg-primary" />}
      <Icon className="size-4 shrink-0" aria-hidden /><span className={cn('truncate', folded && 'sr-only')}>{label}</span>{to === '/alerts' && <Count n={firing} className={folded ? 'absolute top-0 right-0' : 'ml-auto'} />}
    </Link>
  ))
  return (
    <div className={cn('hidden shrink-0 lg:block', folded ? 'w-[4.25rem]' : 'w-56')}>
    {/* fixed, not sticky: Motion then knows its highlight does not move with the page */}
    <m.nav layoutScroll aria-label="Main" className={cn('fixed top-16 bottom-0 left-0 flex flex-col gap-1 overflow-y-auto border-r bg-sidebar px-3 py-4', folded ? 'w-[4.25rem]' : 'w-56')}>
      {NAV.slice(0, -1).map(([to, label, Icon]) => link(to, label, Icon))}
      {tanks.length > 0 && <p className={cn('mt-2 border-t pt-3 pb-1 text-xs font-medium text-muted-foreground', folded ? 'text-center' : 'px-3')}>Tanks</p>}
      {tanks.map((t, i) => <Near as="div" key={t.id} height={44} first={i < 12} className="shrink-0" stand={<span className={cn(item, folded && 'sr-only')}>{t.name}</span>}>{() => link(`/tanks/${t.id}`, t.name, Waves)}</Near>)}
      <div className="mt-auto flex flex-col gap-1 border-t pt-3">
        {link(NAV[4][0], NAV[4][1], NAV[4][2])}
        {tipped('Widen menu', <button type="button" aria-expanded={!folded} className={cn(item, 'text-muted-foreground hover:bg-muted hover:text-foreground')}
          onClick={() => { localStorage.setItem(FOLDED, folded ? '0' : '1'); setFolded(!folded) }}>
          {folded ? <PanelLeftOpen className="size-4 shrink-0" aria-hidden /> : <PanelLeftClose className="size-4 shrink-0" aria-hidden />}<span className={cn(folded && 'sr-only')}>{folded ? 'Widen menu' : 'Narrow menu'}</span>
        </button>)}
      </div>
    </m.nav>
    </div>
  )
}

/** Where you are, and when a tank was last heard from. */
function Where() {
  const { pathname } = useLocation()
  const tanks = useTanks(named).data ?? [], heard = useTanks(heardIn).data ?? 0
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const tank = tanks.find((t) => t.id === pathname.split('/')[2])
  const page = titleFor(pathname).split(' · ')[0]
  return (
    <div className="hidden min-w-0 flex-1 items-baseline gap-3 pl-2 md:flex">
      <p className="truncate text-sm font-medium">{tank ? `${tank.name}${page === 'Tank' ? '' : ` / ${page}`}` : page}</p>
      {heard > 0 && <p className="truncate text-xs text-muted-foreground">Last reading {ago(Math.max(0, now - heard))}</p>}
    </div>
  )
}

/** Phones and tablets: the places people go, within reach of a thumb, with Feed in the middle once there is a tank. */
function TabBar() {
  const { pathname } = useLocation()
  const firing = useFiring()
  const tanks = useTanks(reachable).data ?? []
  const on = (to: string) => pathname === to || (to === '/settings' && pathname.startsWith('/settings/'))
  type Tab = [string, string, typeof Bell]
  const alerts: Tab = ['/alerts', 'Alerts', Bell]
  const left: Tab[] = [['/', 'Overview', Fish], ...(tanks.length === 1 ? [[`/tanks/${tanks[0].id}`, tanks[0].name, Waves] as Tab] : [alerts])]
  const right: Tab[] = [...(tanks.length === 1 ? [alerts] : tanks.length ? [['/updates', 'Updates', Cpu] as Tab] : []), ['/settings', 'Settings', Gear]]
  const tab = ([to, label, Icon]: Tab) => (
    <Link key={to} to={to} aria-current={on(to) ? 'page' : undefined} className={cn('flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium outline-none press focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset', on(to) ? 'text-primary' : 'text-muted-foreground')}>
      <span className="relative isolate grid h-7 w-14 place-items-center">{on(to) && <Pill group="tabs" className="rounded-full bg-primary/15" />}<Icon className="size-5" aria-hidden />{to === '/alerts' && <Count n={firing} className="absolute -top-1 left-7" />}</span><span className="max-w-full truncate">{label}</span>
    </Link>
  )
  return (
    <m.nav layoutScroll aria-label="Tabs" className="fixed inset-x-0 bottom-0 z-30 flex bg-sidebar pb-[env(safe-area-inset-bottom)] lg:hidden">
      {left.map(tab)}
      {tanks.length > 0 && <FeedTab tanks={tanks} />}
      {right.map(tab)}
    </m.nav>
  )
}

/** The phone's browser bar takes the colour of the theme in use. */
function ThemeColor() {
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    const id = requestAnimationFrame(() => document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.body).backgroundColor))     // after next-themes has switched the class
    return () => cancelAnimationFrame(id)
  }, [resolvedTheme])
  return null
}

function Shell() {
  const live = useLiveStatus()
  const { pathname } = useLocation()
  const back = backTarget(pathname), main = useRef<HTMLElement>(null), first = useRef(true)
  useEffect(() => {
    document.title = titleFor(pathname)
    if (first.current) { first.current = false; return }
    main.current?.focus({ preventScroll: true })            // screen readers start the new page at its content
  }, [pathname])
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2">Skip to content</a>
      {/* the menu holds Alerts and Settings, and Settings holds signing out */}
      <header className="sticky top-0 z-20 h-16 border-b bg-background">{/* 4rem with its border: the sidebar fills exactly what is left */}
        <div className="flex h-full items-center justify-between gap-3 px-4">
          <Link to="/" className="flex min-h-11 items-center gap-2 font-mono text-lg font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Fish className="size-5" aria-hidden /></span>TankCtl
          </Link>
          <Where />
          <div className="flex items-center gap-2">
            <TankSearch />
            <LiveDot live={live} />
            <span className="hidden sm:contents"><ThemeToggle /></span>            {/* on phones the theme lives in Settings: the header has no room */}
          </div>
        </div>
      </header>
      <div className="flex">
      {useWide() && <Sidebar />}
      <main id="main" ref={main} tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[100rem] px-4 pt-6 pb-24 outline-none lg:px-6 lg:pb-8">
        <PendingTanks />
        {back && <BackLink to={back.to}>{back.label}</BackLink>}
        <div key={pageKey(pathname)} className="enter">
        <PageError><Suspense fallback={<Loading as="settings" />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/tanks/:id" element={<Tank />} />
          <Route path="/tanks/:id/history" element={<History />} />
          <Route path="/alerts" element={<Alerts />} />
          <Route path="/settings/:section?" element={<Settings />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/alerts/notifications" element={<Notifications />} />
          <Route path="/tanks/:id/schedule" element={<OldSchedule />} />
          <Route path="/tanks/:id/settings/:section?" element={<TankSettings />} />
          <Route path="*" element={<p>Not found. <Link className="inline-block py-3 underline" to="/">Back to overview</Link></p>} />
        </Routes>
        </Suspense></PageError>
        </div>
      </main>
      </div>
      <TabBar />
    </>
  )
}

/** Old bookmarks of the schedule page. */
const OldSchedule = () => <Navigate replace to={`/tanks/${useParams().id}/settings/schedule`} />

function App() {
  // the hub is out of reach, which is not the same as signed out: show what was last seen and keep asking
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false, refetchInterval: (q) => (q.state.status === 'error' && unreachable(q.state.error) ? 5000 : false) })
  const was = useRef(false)                                 // signed in earlier in this page: an expiry then keeps the page (and unsaved edits) under the sign-in box
  const away = useRef(false)
  if (me.isError) away.current = unreachable(me.error)
  else if (me.data) away.current = false
  const offline = away.current && (me.isError || me.isPending)
  if (me.isPending && !offline) { was.current = false; return null }
  if (me.isError && !offline && !was.current) return <Login />
  if (!offline) was.current = true
  const expired = me.isError && !offline
  return <><div inert={expired}><LiveProvider><Shell /></LiveProvider></div>{expired && <Login expired />}</>      // the shell itself says when it is reconnecting
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <ThemeColor />
      <QueryClientProvider client={qc}>
        <Motion><BrowserRouter><App /></BrowserRouter></Motion>
        <Toaster position="bottom-right" offset={{ bottom: 'var(--toast-bottom)', right: '1.5rem' }} mobileOffset={{ bottom: 'var(--toast-bottom)' }} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
