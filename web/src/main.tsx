import { QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { api } from '@/lib/api'
import { LiveProvider, useLiveStatus } from '@/lib/live-provider'
import { makeQueryClient } from '@/lib/query'
import { Dashboard, Login, Tank } from './routes'
import './index.css'

const qc = makeQueryClient()

function Shell() {
  const live = useLiveStatus()
  const client = useQueryClient()
  const out = useMutation({ mutationFn: api.logout, onSuccess: () => client.resetQueries() })
  return (
    <div className="mx-auto max-w-5xl p-4">
      <header className="mb-6 flex items-center justify-between gap-3">
        <Link to="/" className="font-semibold">TankCtl</Link>
        <div className="flex items-center gap-3">
          {!live && <span role="status" className="text-sm text-amber-600">live updates paused</span>}
          <Button variant="ghost" size="sm" onClick={() => out.mutate()}>Sign out</Button>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/tanks/:id" element={<Tank />} />
        <Route path="*" element={<p>Not found. <Link className="underline" to="/">Back</Link></p>} />
      </Routes>
    </div>
  )
}

function App() {
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false })
  if (me.isPending) return null
  if (me.isError) return <Login />
  return <LiveProvider><Shell /></LiveProvider>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <QueryClientProvider client={qc}>
        <BrowserRouter><App /></BrowserRouter>
        <Toaster position="top-center" />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
