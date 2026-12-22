/** Note a water change, a feed, a filter clean: it shows in Activity and on the history charts. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { say } from '@/components/notice'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api } from '@/lib/api'
import { NOTE_KINDS } from '@/lib/present'

export function AddNote({ tankId, open, onClose }: { tankId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const [kind, setKind] = useState('water_change'), [text, setText] = useState('')
  const add = useMutation({
    mutationFn: () => api.addNote(tankId, { kind, text }),
    onSuccess: () => { say(['Note added', [NOTE_KINDS[kind], text.trim()].filter(Boolean).join(': ')]); setText(''); onClose(); void qc.invalidateQueries({ queryKey: ['events', tankId] }) },
    onError: (e) => toast.error(e.message),
  })
  const submit = (e: FormEvent) => { e.preventDefault(); if (!add.isPending) add.mutate() }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a note</DialogTitle><DialogDescription>Recorded as of now.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Label htmlFor="note-kind">What happened</Label>
          <select id="note-kind" value={kind} onChange={(e) => setKind(e.target.value)} className="h-11 rounded-lg border border-input bg-transparent px-3 text-base dark:bg-input/12 md:text-sm">
            {Object.entries(NOTE_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Label htmlFor="note-text">Details (optional)</Label>
          <Input id="note-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="30% water" autoComplete="off" className="h-11" />
          <Button size="lg" type="submit" disabled={add.isPending}>Save note</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
