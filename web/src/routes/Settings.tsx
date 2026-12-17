import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useLocation, Link } from 'react-router-dom'
import { BellRing, Database, Info, KeyRound, Monitor, Server, Cpu, Settings2 } from 'lucide-react'
import { Loading } from '@/components/bits'
import { AboutCard, DataCard, DisplayCard, PasswordForm, Section, SignOutAll, TanksCard, TimingForm, TokensCard } from '@/components/settings'
import { api } from '@/lib/api'

const SECTIONS = [['display', 'Display'], ['tanks', 'Tanks'], ['firmware', 'Firmware'], ['alerts', 'Alert timing'], ['account', 'Account'], ['data', 'Data and backup'], ['about', 'About']] as const

export function Settings() {
  const s = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const { hash } = useLocation()
  const about = useQuery({ queryKey: ['about'], queryFn: api.about, refetchInterval: 30_000 })
  useEffect(() => { if (s.data && hash) document.getElementById(hash.slice(1))?.scrollIntoView() }, [!!s.data])           // eslint-disable-line react-hooks/exhaustive-deps
  if (s.isPending) return <Loading />
  const data = s.data!
  if (s.error && !s.data) return <p role="alert" className="text-destructive">Could not load settings: {s.error.message}</p>
  return (
    <div className="flex flex-col gap-8">
      <PageHeader Icon={Settings2} title="Settings">Your account, your tanks, and how the hub behaves.</PageHeader>
      <nav aria-label="Sections" className="sticky top-16 z-10 -mx-4 flex gap-1 overflow-x-auto border-b bg-background px-4 py-2">
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className="flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">{label}</a>)}
      </nav>
      <div className="gap-6 xl:columns-2 [&>section]:mb-6 [&>section]:break-inside-avoid">
      <Section id="display" title="Display" Icon={Monitor}><DisplayCard /></Section>
      <Section id="tanks" title="Tanks" Icon={Server}><TanksCard /></Section>
      <Section id="firmware" title="Firmware" Icon={Cpu}><Button asChild variant="outline" size="lg" className="w-fit"><Link to="/updates">Open Updates</Link></Button></Section>
      <Section id="alerts" title="Alert timing" Icon={BellRing}><TimingForm key={JSON.stringify([data.quiet, data.remind_after_min])} s={data} /></Section>
      <Section id="account" title="Account" Icon={KeyRound}><PasswordForm /><TokensCard /><SignOutAll /></Section>
      <Section id="data" title="Data and backup" Icon={Database}><DataCard s={data} about={about.data} /></Section>
      <Section id="about" title="About this hub" Icon={Info}><AboutCard about={about.data} failed={about.isError} /></Section>
      </div>
    </div>
  )
}
