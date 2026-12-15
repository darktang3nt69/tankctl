import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'

const FIELDS = [['id', 'Device id', 'tank1'], ['name', 'Name', 'Living room'], ['address', 'Address', 'http://192.168.1.50'], ['token', 'Device token', '']] as const

export function AddTank({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const add = useMutation({ mutationFn: api.addTank, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['tanks'] }); onClose() }, onError: (e) => toast.error(e.message) })
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    add.mutate(Object.fromEntries(new FormData(e.currentTarget)) as { id: string; name: string; address: string; token: string })
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a tank</DialogTitle><DialogDescription>Point the hub at a device on your network.</DialogDescription></DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={submit}>
          {FIELDS.map(([k, label, ph]) => (
            <div key={k} className="flex flex-col gap-1.5">
              <Label htmlFor={`add-${k}`}>{label}</Label>
              <Input id={`add-${k}`} name={k} placeholder={ph} required autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" className={k === 'token' ? 'h-11 text-security' : 'h-11'} type="text" {...(k === 'id' && { pattern: '[\\w-]{1,40}', title: 'Letters, numbers, dash or underscore' })} {...(k === 'address' && { pattern: 'https?://\\S+', title: 'Starts with http:// or https://' })} />
            </div>
          ))}
          <Button type="submit" size="lg" disabled={add.isPending}>{add.isPending ? 'Adding…' : 'Add tank'}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
