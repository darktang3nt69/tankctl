import { QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Cpu, Fish, LogOut, Send, Settings as Gear, Waves } from 'lucide-react'
import { ThemeProvider, useTheme } from 'next-themes'
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { PendingTanks } from '@/components/PendingTanks'
import { BackLink, LiveDot, ThemeToggle } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { api } from '@/lib/api'
import { LiveProvider, useLiveStatus, useTanks, SAVED } from '@/lib/live-provider'
import { backTarget, titleFor } from '@/lib/nav'
import { makeQueryClient } from '@/lib/query'
import { cn } from '@/lib/utils'
import { Alerts } from './routes/Alerts'
import { Notifications } from './routes/Notifications'
import { Dashboard } from './routes/Dashboard'
import { History } from './routes/History'
import { Login } from './routes/Login'
import { Schedule } from './routes/Schedule'
import { Settings } from './routes/Settings'
import { Updates } from './routes/Updates'
import { Tank } from './routes/Tank'
import './index.css'

const qc = makeQueryClient()

const NAV = [['/', 'Overview', Fish], ['/alerts', 'Alerts', Bell], ['/alerts/notifications', 'Notifications', Send], ['/updates', 'Updates', Cpu], ['/settings', 'Settings', Gear]] as const

/** Wide screens only; the header icons cover phones and tablets. */
function Sidebar() {
  const { pathname } = useLocation()
  const tanks = Object.values(useTanks().data ?? {})
  const link = (to: string, label: string, Icon: typeof Bell) => (
    <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={cn('relative flex min-h-11 min-w-0 items-center gap-3 rounded-lg px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/60', pathname === to ? 'bg-primary/12 text-foreground before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-full before:bg-primary [&_svg]:text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
      <Icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{label}</span>
    </Link>
  )
  return (
    <nav aria-label="Main" className="sticky top-20 hidden w-52 shrink-0 flex-col gap-1 self-start py-6 pl-4 lg:flex">
      {NAV.map(([to, label, Icon]) => link(to, label, Icon))}
      {tanks.length > 0 && <p className="px-3 pt-4 pb-1 text-xs font-medium text-muted-foreground">Tanks</p>}
      {tanks.map((t) => link(`/tanks/${t.id}`, t.name, Waves))}
    </nav>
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
        <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={cn('flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset', pathname === to ? 'text-primary' : 'text-muted-foreground')}>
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
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex min-h-11 items-center gap-2 font-mono text-lg font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Fish className="size-5" aria-hidden /></span>TankCtl
          </Link>
          <div className="flex items-center gap-2">
            <LiveDot live={live} />
            <Button asChild variant={pathname.startsWith('/alerts') ? 'secondary' : 'ghost'} size="icon"><Link to="/alerts" aria-label="Alerts" title="Alerts" aria-current={pathname.startsWith('/alerts') ? 'page' : undefined}><Bell className="size-5" aria-hidden /></Link></Button>
            <span className="hidden sm:contents"><ThemeToggle /></span>            {/* on phones the theme lives in Settings: the header has no room */}
            <Button asChild variant={pathname === '/settings' ? 'secondary' : 'ghost'} size="icon"><Link to="/settings" aria-label="Settings" title="Settings" aria-current={pathname === '/settings' ? 'page' : undefined}><Gear className="size-5" aria-hidden /></Link></Button>
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={() => out.mutate()}><LogOut className="size-5" aria-hidden /></Button>
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-7xl">
      <Sidebar />
      <main id="main" ref={main} tabIndex={-1} className="mx-auto w-full min-w-0 max-w-5xl px-4 pt-6 pb-24 outline-none lg:pb-6">
        <PendingTanks />
        {back && <div className="lg:hidden"><BackLink to={back.to}>{back.label}</BackLink></div>}
        <div key={pathname} className="enter">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/tanks/:id" element={<Tank />} />
          <Route path="/tanks/:id/history" element={<History />} />
          <Route path="/alerts" element={<Alerts />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/alerts/notifications" element={<Notifications />} />
          <Route path="/tanks/:id/schedule" element={<Schedule />} />
          <Route path="*" element={<p>Not found. <Link className="underline" to="/">Back to overview</Link></p>} />
        </Routes>
        </div>
      </main>
      </div>
      <TabBar />
    </>
  )
}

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
        <BrowserRouter><App /></BrowserRouter>
        <Toaster position="top-center" />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
