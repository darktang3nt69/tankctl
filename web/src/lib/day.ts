import { useQuery } from '@tanstack/react-query'
import { api } from './api'

/** A tank's last 24 hours, a point every 5 minutes. The overview and the tank page share it. */
export const useDay = (id: string, enabled = true) =>
  useQuery({ queryKey: ['history', id], queryFn: () => api.history(id, Math.floor(Date.now() / 1000) - 86_400, 300), refetchInterval: 60_000, enabled })
