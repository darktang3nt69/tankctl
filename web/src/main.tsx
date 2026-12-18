import { QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Cpu, Fish, LogOut, PanelLeftClose, PanelLeftOpen, Send, Settings as Gear, Waves } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import { ThemeProvider, useTheme } from 'next-themes'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { PendingTanks } from '@/components/PendingTanks'
import { BackLink, LiveDot, ThemeToggle } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { api } from '@/lib/api'
import { LiveProvider, useLiveStatus, useTanks, SAVED } from '@/lib/live-provider'
import { backTarget, titleFor } from '@/lib/nav'
import { ago } from '@/lib/status'
import { makeQueryClient } from '@/lib/query'
import { cn } from '@/lib/utils'
import { Alerts } from './routes/Alerts'
import { Notifications } from './routes/Notifications'
import { Dashboard } from './routes/Dashboard'
import { History } from './routes/History'
import { Login } from './routes/Login'
import { Settings } from './routes/Settings'
import { Updates } from './routes/Updates'
import { Tank } from './routes/Tank'
import { TankSettings } from './routes/TankSettings'
import './index.css'

const qc = makeQueryClient()

const NAV = [['/', 'Overview', Fish], ['/alerts', 'Alerts', Bell], ['/alerts/notifications', 'Notifications', Send], ['/updates', 'Updates', Cpu], ['/settings', 'Settings', Gear]] as const

const FOLDED = 'tankctl-nav-folded'

/** Wide screens only; the tab bar covers phones and tablets. Folded, it is icons with names on hover. */
function Sidebar() {
  const { pathname } = useLocation()
  const tanks = Object.values(useTanks().data ?? {})
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED) === '1')
  const item = 'relative flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/60'
  const at = (to: string) => pathname === to || (to === '/settings' && pathname.startsWith('/settings/'))
  const link = (to: string, label: string, Icon: typeof Bell) => (
    <Link key={to} to={to} title={folded ? label : undefined} aria-current={at(to) ? 'page' : undefined} className={cn(item, at(to) ? 'bg-primary/12 text-foreground before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-full before:bg-primary [&_svg]:text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
      <Icon className="size-4 shrink-0" aria-hidden /><span className={cn('truncate', folded && 'sr-only')}>{label}</span>
    </Link>
  )
  return (
    <nav aria-label="Main" className={cn('sticky top-16 hidden h-[calc(100dvh-4rem)] shrink-0 flex-col gap-1 overflow-y-auto border-r bg-sidebar px-3 py-4 lg:flex', folded ? 'w-[4.25rem]' : 'w-56')}>
      {NAV.slice(0, -1).map(([to, label, Icon]) => link(to, label, Icon))}
      {tanks.length > 0 && <p className={cn('px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground', folded && 'sr-only')}>Tanks</p>}
      {tanks.map((t) => link(`/tanks/${t.id}`, t.name, Waves))}
      <div className="mt-auto flex flex-col gap-1 border-t pt-3">
        {link(NAV[4][0], NAV[4][1], NAV[4][2])}
        <button type="button" aria-expanded={!folded} title={folded ? 'Widen menu' : undefined} className={cn(item, 'text-muted-foreground hover:bg-muted hover:text-foreground')}
          onClick={() => { localStorage.setItem(FOLDED, folded ? '0' : '1'); setFolded(!folded) }}>
          {folded ? <PanelLeftOpen className="size-4 shrink-0" aria-hidden /> : <PanelLeftClose className="size-4 shrink-0" aria-hidden />}<span className={cn(folded && 'sr-only')}>{folded ? 'Widen menu' : 'Narrow menu'}</span>
        </button>
      </div>
    </nav>
  )
}

/** Where you are, and when a tank was last heard from. */
function Where() {
  const { pathname } = useLocation()
  const tanks = Object.values(useTanks().data ?? {})
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => { const i = setInterval(() => setNow(Date.now() / 1000), 15_000); return () => clearInterval(i) }, [])
  const heard = Math.max(0, ...tanks.map((t) => t.last_seen ?? 0))
  const tank = tanks.find((t) => pathname.startsWith(`/tanks/${t.id}`))
  const page = titleFor(pathname).split(' · ')[0]
  return (
    <div className="hidden min-w-0 flex-1 items-baseline gap-3 pl-2 md:flex">
      <p className="truncate text-sm font-medium">{tank ? `${tank.name}${page === 'Tank' ? '' : ` / ${page}`}` : page}</p>
      {heard > 0 && <p className="truncate text-xs text-muted-foreground">Last reading {ago(Math.max(0, now - heard))}</p>}
    </div>
  )
}

/** Alerts, with how many are firing right now. */
function AlertsButton() {
  const { pathname } = useLocation()
  const n = Object.values(useTanks().data ?? {}).reduce((sum, t) => sum + (t.alerts?.length ?? 0), 0)
  const here = pathname.startsWith('/alerts')
  return (
    <Button asChild variant={here ? 'secondary' : 'ghost'} size="icon" className="relative">
      <Link to="/alerts" aria-label={n ? `Alerts, ${n} active` : 'Alerts'} title="Alerts" aria-current={here ? 'page' : undefined}>
        <Bell className="size-5" aria-hidden />
        {n > 0 && <span aria-hidden className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-background">{n}</span>}
      </Link>
    </Button>
  )
}

/** Phones and tablets: the four places people go, within reach of a thumb. */
function TabBar() {
  const { pathname } = useLocation()
  const tanks = Object.values(useTanks().data ?? {})
  const tabs: [string, string, typeof Bell][] = [['/', 'Overview', Fish], ...(tanks.length === 1 ? [[`/tanks/${tanks[0].id}`, tanks[0].name, Waves] as [string, string, typeof Bell]] : []), ['/alerts', 'Alerts', Bell], ['/settings', 'Settings', Gear]]
  return (
    <nav aria-label="Tabs" className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden">
      {tabs.map(([to, label, Icon]) => (
        <Link key={to} to={to} aria-current={(pathname === to || (to === '/settings' && pathname.startsWith('/settings/'))) ? 'page' : undefined} className={cn('flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset', (pathname === to || (to === '/settings' && pathname.startsWith('/settings/'))) ? 'text-primary' : 'text-muted-foreground')}>
          <Icon className="size-5" aria-hidden /><span className="max-w-full truncate">{label}</span>
        </Link>
      ))}
    </nav>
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
  const client = useQueryClient()
  const { pathname } = useLocation()
  const back = backTarget(pathname), main = useRef<HTMLElement>(null), first = useRef(true)
  useEffect(() => {
    document.title = titleFor(pathname)
    if (first.current) { first.current = false; return }
    main.current?.focus({ preventScroll: true })            // screen readers start the new page at its content
  }, [pathname])
  const out = useMutation({ mutationFn: api.logout, onSuccess: () => { localStorage.removeItem(SAVED); return client.resetQueries() }, onError: (e) => toast.error(`Could not sign out: ${e.message}`) })
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2">Skip to content</a>
      <header className="sticky top-0 z-20 border-b bg-background">
        <div className="flex h-16 items-center justify-between gap-3 px-4">
          <Link to="/" className="flex min-h-11 items-center gap-2 font-mono text-lg font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Fish className="size-5" aria-hidden /></span>TankCtl
          </Link>
          <Where />
          <div className="flex items-center gap-2">
            <LiveDot live={live} />
            <AlertsButton />
            <span className="hidden sm:contents"><ThemeToggle /></span>            {/* on phones the theme lives in Settings: the header has no room */}
            <Button asChild variant={pathname.startsWith('/settings') ? 'secondary' : 'ghost'} size="icon"><Link to="/settings" aria-label="Settings" title="Settings" aria-current={pathname.startsWith('/settings') ? 'page' : undefined}><Gear className="size-5" aria-hidden /></Link></Button>
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={() => out.mutate()}><LogOut className="size-5" aria-hidden /></Button>
          </div>
        </div>
      </header>
      <div className="flex">
      <Sidebar />
      <main id="main" ref={main} tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[100rem] px-4 pt-6 pb-24 outline-none lg:px-6 lg:pb-8">
        <PendingTanks />
        {back && <BackLink to={back.to}>{back.label}</BackLink>}
        <div key={pathname} className="enter">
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
          <Route path="*" element={<p>Not found. <Link className="underline" to="/">Back to overview</Link></p>} />
        </Routes>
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
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false })
  const was = useRef(false)                                 // signed in earlier in this page: an expiry then keeps the page (and unsaved edits) under the sign-in box
  if (me.isPending) { was.current = false; return null }
  if (me.isError && !was.current) return <Login />
  was.current = true
  return <><div inert={me.isError}><LiveProvider><Shell /></LiveProvider></div>{me.isError && <Login expired />}</>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <ThemeColor />
      <QueryClientProvider client={qc}>
        <MotionConfig reducedMotion="user"><BrowserRouter><App /></BrowserRouter></MotionConfig>
        <Toaster position="top-center" />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
