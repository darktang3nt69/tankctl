import { PageHeader } from '@/components/PageHeader'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Send, Smartphone, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { AddDiscord, AddPhone } from '@/components/alerts'
import { ThisDevice } from '@/components/ThisDevice'
import { Loading } from '@/components/bits'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type Target } from '@/lib/api'

export function Notifications() {
  const qc = useQueryClient()
  const targets = useQuery({ queryKey: ['targets'], queryFn: api.targets })
  const [removing, setRemoving] = useState<Target | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['targets'] })
  const fail = (e: Error) => toast.error(e.message)
  const add = useMutation({ mutationFn: api.addTarget, onSuccess: (_d, t) => toast.success(`${t.name} added`, { description: 'Send a test to check that alerts arrive.' }), onSettled: refresh, onError: fail })
  const test = useMutation({ mutationFn: api.testTarget, onSuccess: (r) => (r.delivered ? toast.success('Test sent', { description: 'Check your phone or channel.' }) : toast.error('The test could not be delivered.')), onError: fail })
  const remove = useMutation({ mutationFn: api.delTarget, onSuccess: () => setRemoving(null), onSettled: refresh, onError: fail })
  if (targets.isPending) return <Loading as="alerts" />
  if (targets.error) return <p role="alert" className="text-destructive">Could not load notifications: {targets.error.message}</p>
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="Notifications">Where alerts are sent when something needs you.</PageHeader>

      <section aria-labelledby="phones">
        <h2 id="phones" className="mb-3 flex items-center gap-2 text-lg font-semibold"><Smartphone className="size-5 text-muted-foreground" aria-hidden />Phone and chat</h2>
        <Card className="py-0">
          <CardContent className="flex flex-col gap-4 p-4">
            {targets.data!.targets.length > 0 && (
              <ul className="flex flex-col divide-y">
                {targets.data!.targets.map((t) => (
                  <li key={t.id} className="flex items-center gap-2 py-2">
                    <div className="min-w-0 flex-1"><p className="text-sm font-medium">{t.name}</p><p className="truncate font-mono text-xs text-muted-foreground">{t.kind === 'discord' ? 'Discord channel' : t.kind === 'webpush' ? 'This app’s own notifications' : (t.config.topic ?? 'Webhook')}</p></div>
                    <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate(t.id)}><Send aria-hidden />Test</Button>
                    <Button variant="destructive" size="icon" aria-label={`Remove ${t.name}`} onClick={() => setRemoving(t)}><Trash2 className="size-5" aria-hidden /></Button>
                  </li>
                ))}
              </ul>
            )}
            <ThisDevice onAdded={refresh} />
            {([['Add a phone (ntfy)', <AddPhone key="p" busy={add.isPending} onAdd={(t) => add.mutate(t)} />], ['Add Discord', <AddDiscord key="d" busy={add.isPending} onAdd={(t) => add.mutate(t)} />]] as const).map(([label, form], i) => (
              <details key={label} className="group" open={targets.data!.targets.length === 0 && i === 0}>
                <summary className="press flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60"><ChevronRight className="size-4 text-muted-foreground transition-[rotate] duration-200 ease-out group-open:rotate-90" aria-hidden />{label}</summary>{form}
              </details>
            ))}
          </CardContent>
        </Card>
      </section>

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove {removing?.name}?</DialogTitle><DialogDescription>Alerts will no longer be sent there.</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="lg" variant="outline" onClick={() => setRemoving(null)}>Cancel</Button>
            <Button size="lg" variant="destructive" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>Yes, remove</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
