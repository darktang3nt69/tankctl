import { PageHeader } from '@/components/PageHeader'
import { useQuery } from '@tanstack/react-query'
import { Fragment } from 'react'
import { Link, useParams } from 'react-router-dom'
import { BellRing, Database, Info, KeyRound, Monitor, Server, Settings2 } from 'lucide-react'
import * as m from 'motion/react-m'
import { Pill } from '@/components/motion'
import { Loading } from '@/components/bits'
import { AboutCard, DataCard, DisplayCard, PasswordForm, Section, SignOut, TanksCard, TimingForm, TokensCard } from '@/components/settings'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'

const SECTIONS = [['display', 'Display', Monitor], ['tanks', 'Tanks', Server], ['alerts', 'Alert timing', BellRing], ['account', 'Account', KeyRound], ['data', 'Data and backup', Database], ['about', 'About', Info]] as const
const tab = 'press relative isolate flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60'
const idle = 'text-muted-foreground hover:bg-muted hover:text-foreground'

export function Settings() {
  const { section } = useParams()
  const [id, label, Icon] = SECTIONS.find(([key]) => key === section) ?? SECTIONS[0]
  const s = useQuery({ queryKey: ['settings'], queryFn: api.settings })
  const about = useQuery({ queryKey: ['about'], queryFn: api.about, refetchInterval: 30_000 })
  if (s.isPending) return <Loading as="settings" />
  const data = s.data!
  if (s.error && !s.data) return <p role="alert" className="text-destructive">Could not load settings: {s.error.message}</p>
  return (
    <div className="flex flex-col gap-8">
      <PageHeader Icon={Settings2} title="Settings">Your account, your tanks, and how the hub behaves.</PageHeader>
      <m.nav layoutScroll aria-label="Sections" className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 py-2">
        {SECTIONS.map(([key, name]) => (
          <Fragment key={key}>
            <Link to={`/settings/${key}`} aria-current={key === id ? 'page' : undefined} className={cn(tab, key === id ? 'text-foreground' : idle)}>{key === id && <Pill group="settings" className="bg-primary/12" />}{name}</Link>
            {key === 'tanks' && <Link to="/updates" className={cn(tab, idle)}>Firmware</Link>}
          </Fragment>
        ))}
      </m.nav>
      <div key={id} className={cn('enter', id !== 'tanks' && 'max-w-3xl')}>
        <Section id={id} title={id === 'about' ? 'About this hub' : label} Icon={Icon}>
          {id === 'display' && <DisplayCard />}
          {id === 'tanks' && <TanksCard />}
          {id === 'alerts' && <TimingForm key={JSON.stringify([data.quiet, data.remind_after_min])} s={data} />}
          {id === 'account' && <><PasswordForm /><TokensCard /><SignOut /></>}
          {id === 'data' && <DataCard s={data} about={about.data} />}
          {id === 'about' && <AboutCard about={about.data} failed={about.isError} />}
        </Section>
      </div>
    </div>
  )
}
