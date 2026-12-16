/** A manual switch: shows "pending" until the tank confirms, never an assumed new state (principle 9). */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api'
import type { Tanks } from './live'

export function useCommand(id: string) {
  const qc = useQueryClient()
  const fail = (e: Error) => toast.error(e.message)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['tanks'] })
  const setPending = (relay: string, on: boolean) =>
    qc.setQueryData<Tanks>(['tanks'], (old) => old?.[id] && { ...old, [id]: { ...old[id], pending: { ...old[id].pending, [relay]: on } } })
  return useMutation({
    mutationFn: ({ run }: { relay: string; done: string; run: () => Promise<unknown>; undo?: string }) => run(),
    onSuccess: (_d, { done, undo }) => toast.success(done, undo ? { action: { label: 'Undo', onClick: () => { api.cancel(id, undo).then(refresh, fail) } } } : undefined),
    onMutate: ({ relay }) => setPending(relay, true),
    onSettled: (_d, _e, { relay }) => { setPending(relay, false); refresh() },
    onError: fail,
  })
}
