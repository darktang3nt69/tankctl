/** Rename a tank, or point it at a new address or token, without removing it and losing its history. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { say } from '@/components/notice'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FileInput } from '@/components/FileInput'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'
import { photoUrl, shrink } from '@/lib/photo'

export function EditTank({ tank, onClose }: { tank: { id: string; name: string; address?: string | null; photo?: number | null }; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(tank.name), [address, setAddress] = useState(tank.address ?? ''), [token, setToken] = useState('')
  const save = useMutation({
    mutationFn: () => api.editTank(tank.id, { ...(name !== tank.name && { name }), ...(address !== (tank.address ?? '') && { address }), ...(token && { token }) }),
    onSuccess: () => { say([`${name} updated`, `Changed: ${[name !== tank.name && 'name', address !== (tank.address ?? '') && 'address', token && 'token'].filter(Boolean).join(', ')}.`]); onClose(); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
    onError: (e) => toast.error(e.message),
  })
  const photo = useMutation({
    mutationFn: async (file: File | null) => (file ? api.putPhoto(tank.id, await shrink(file)) : api.delPhoto(tank.id)),
    onSuccess: (_d, file) => { say(file ? ['Picture changed', `${tank.name}: it shows behind the tank's name.`] : ['Picture removed', `${tank.name}: the usual water background is back.`]); void qc.invalidateQueries({ queryKey: ['tanks'] }) },
    onError: (e) => toast.error(e.message),
  })
  const dirty = name !== tank.name || address !== (tank.address ?? '') || token !== ''
  const submit = (e: FormEvent) => { e.preventDefault(); if (dirty && !save.isPending) save.mutate() }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit {tank.name}</DialogTitle><DialogDescription>History and schedules stay with the tank.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3" autoComplete="off">
          <Label htmlFor="edit-name">Name</Label><Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} required className="h-11" />
          <Label htmlFor="edit-address">Address</Label><Input id="edit-address" value={address} onChange={(e) => setAddress(e.target.value)} required pattern="https?://\S+" title="Starts with http:// or https://" spellCheck={false} className="h-11 font-mono" />
          <Label htmlFor="edit-token">New device token</Label><Input id="edit-token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Leave empty to keep the current one" autoComplete="off" spellCheck={false} className="h-11 text-security" />
          <Button size="lg" type="submit" disabled={!dirty || save.isPending}>Save changes</Button>
        </form>
        <div className="flex flex-col gap-2 border-t pt-3">
          <Label htmlFor="edit-photo">Picture shown behind the tank's name</Label>
          {tank.photo && <img src={photoUrl(tank)} alt={`Current picture of ${tank.name}`} className="h-28 w-full rounded-lg object-cover" />}
          <FileInput id="edit-photo" accept="image/*" disabled={photo.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f) photo.mutate(f); e.target.value = '' }} />
          {tank.photo && <Button variant="destructive" size="lg" className="w-fit" loading={photo.isPending} onClick={() => photo.mutate(null)}>Remove picture</Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
