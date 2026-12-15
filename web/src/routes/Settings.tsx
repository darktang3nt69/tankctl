import { useQuery } from '@tanstack/react-query'
import { BellRing, Database, Info, KeyRound, Monitor, Server } from 'lucide-react'
import { Loading } from '@/components/bits'
import { AboutCard, DataCard, DisplayCard, PasswordForm, Section, SignOutAll, TanksCard, TimingForm, TokensCard } from '@/components/settings'
import { api } from '@/lib/api'

export function Settings() {
  const s = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const about = useQuery({ queryKey: ['about'], queryFn: api.about, refetchInterval: 30_000 })
  if (s.isPending) return <Loading />
  const data = s.data!
  if (s.error && !s.data) return <p role="alert" className="text-destructive">Could not load settings: {s.error.message}</p>
  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <div><h1 className="text-2xl font-semibold">Settings</h1><p className="text-sm text-muted-foreground">Your account, your tanks, and how the hub behaves.</p></div>
      <Section id="display" title="Display" Icon={Monitor}><DisplayCard /></Section>
      <Section id="tanks" title="Tanks" Icon={Server}><TanksCard /></Section>
      <Section id="alerts" title="Alert timing" Icon={BellRing}><TimingForm key={JSON.stringify([data.quiet, data.remind_after_min])} s={data} /></Section>
      <Section id="account" title="Account" Icon={KeyRound}><PasswordForm /><TokensCard /><SignOutAll /></Section>
      <Section id="data" title="Data and backup" Icon={Database}><DataCard s={data} about={about.data} /></Section>
      <Section id="about" title="About this hub" Icon={Info}><AboutCard about={about.data} failed={about.isError} /></Section>
    </div>
  )
}
