/** New devices asking to join. Stays on every page until each one is accepted or rejected: there is no dismiss. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { say } from '@/components/notice'
import { Folding } from '@/components/motion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, type Pending } from '@/lib/api'

function Ask({ p }: { p: Pending }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const act = useMutation({
    mutationFn: (yes: boolean) => (yes ? api.acceptPending(p.id, name.trim() || p.id, p.key) : api.rejectPending(p.id)),
    onSuccess: (_d, yes) => say(yes ? [`${name.trim() || p.id} added`, 'It is on the overview now.'] : [`${p.id} rejected`, 'It was not added.']),
    onError: (e) => toast.error(e.message),
    onSettled: () => { for (const k of ['pending', 'tanks']) void qc.invalidateQueries({ queryKey: [k] }) },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); if (!act.isPending) act.mutate(true) }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl bg-primary/10 p-4 ring-1 ring-primary/40">
      <div>
        <p className="text-sm font-semibold">New tank waiting: <span className="font-mono">{p.id}</span></p>
        <p className="font-mono text-xs text-muted-foreground">{p.address}, {p.mac || 'no MAC'}{p.fw && `, firmware ${p.fw}`}</p>
        {p.replaces && <p className="mt-1 text-sm text-warning">A tank called {p.id} already exists. Accept only if you reset or replaced that device: it takes over the existing tank.</p>}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {!p.replaces && (
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">Name
            <Input aria-label={`Name for ${p.id}`} value={name} onChange={(e) => setName(e.target.value)} placeholder={p.id} autoComplete="off" className="h-11 w-56 text-foreground" />
          </label>
        )}
        <Button type="submit" size="lg" disabled={act.isPending}>Accept</Button>
        <Button type="button" size="lg" variant="destructive" disabled={act.isPending} onClick={() => act.mutate(false)}>Reject</Button>
      </div>
    </form>
  )
}

export function PendingTanks() {
  const q = useQuery({ queryKey: ['pending'], queryFn: api.pending, refetchInterval: 10_000 })
  return <AnimatePresence initial={false}>{q.data?.pending.map((p) => <Folding key={p.id}><div className="pb-4"><Ask p={p} /></div></Folding>)}</AnimatePresence>
}
