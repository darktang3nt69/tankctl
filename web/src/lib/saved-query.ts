import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'

const PREFIX = 'tankctl-saved:'
const read = (at: string) => { try { return JSON.parse(localStorage.getItem(at) ?? 'null') ?? undefined } catch { return undefined } }

/** A query that starts from the last visit's answer, so a card has its final size at once. For showing only: never start a form from it. */
export function useSavedQuery<T extends object>(key: [string, string], queryFn: () => Promise<T>, refetchInterval?: number) {
  const at = PREFIX + key.join(':')
  const q = useQuery<T>({ queryKey: key, queryFn, refetchInterval, placeholderData: () => read(at) })
  useEffect(() => { if (q.data && !q.isPlaceholderData) localStorage.setItem(at, JSON.stringify(q.data)) }, [at, q.data, q.isPlaceholderData])
  return q
}

/** On signing out. Display choices stay. */
export const forgetSaved = () => Object.keys(localStorage).filter((k) => k === 'tankctl-tanks' || k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k))
