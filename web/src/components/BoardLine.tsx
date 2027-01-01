/** Which software the board runs, whether the hub has checked that it is this board, and whether a newer version waits. */
import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '@/lib/api'
import type { TankView } from '@/lib/status'

const parts = (v: string) => v.split(/[.+-]/).slice(0, 3).map(Number)
export const newer = (a: string, b: string) => { const x = parts(a), y = parts(b), i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i] }

export function BoardLine({ t }: { t: TankView }) {
  const firmware = useQuery({ queryKey: ['firmware'], queryFn: api.firmware })
  const fw = t.state?.fw
  if (!fw) return null
  const update = firmware.data?.firmware.map((f) => f.version).filter((v) => newer(v, fw)).sort((a, b) => (newer(a, b) ? -1 : 1))[0]
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <ShieldCheck className="size-4 shrink-0" aria-hidden />
      <span>Board software {fw}.{t.proven === true && ' Identity checked.'}{t.proven === false && ' Too old for the identity check.'}</span>
      {update && <Link to="/updates" className="press rounded-md py-1 font-medium text-primary underline-offset-4 hover:underline">{update} is ready to install</Link>}
    </p>
  )
}
