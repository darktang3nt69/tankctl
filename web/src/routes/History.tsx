import { toUnit, unitLabel, usePrefs } from '@/lib/prefs'
import { useQuery } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'
import { RangePicker, SeriesChart } from '@/components/history'
import { Loading } from '@/components/bits'
import { api } from '@/lib/api'
import { RANGES, chartModel, type RangeId } from '@/lib/chart'

export function History() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const r = RANGES.find((x) => x.id === params.get('range')) ?? RANGES[0], range = r.id
  const [prefs] = usePrefs()
  const setRange = (id: RangeId) => setParams({ range: id }, { replace: true })
  const tank = useQuery({ queryKey: ['tank', id], queryFn: () => api.state(id) })
  const q = useQuery({ queryKey: ['history', id, range], queryFn: () => api.history(id, Math.floor(Date.now() / 1000) - r.secs, r.step), refetchInterval: 60_000 })
  if (q.isPending) return <Loading />
  if (q.error && !q.data) return <p role="alert" className="text-destructive">Could not load history: {q.error.message}</p>
  const now = Math.floor(Date.now() / 1000), opt = { from: now - r.secs, to: now, step: r.step, w: 300, h: 100 }
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">History</h1>
        <p className="text-sm text-muted-foreground">{tank.data?.name ?? id}, averaged over {r.step / 60} minutes.</p>
      </div>
      <RangePicker value={range} onChange={setRange} />
      <SeriesChart title="Water temperature" unit={unitLabel(prefs.unit)} model={chartModel(q.data.samples.map((x) => ({ ...x, water_temp: x.water_temp == null ? null : toUnit(x.water_temp, prefs.unit) })), 'water_temp', opt)} secs={r.secs} />
      <SeriesChart title="TDS" unit="ppm" model={chartModel(q.data.samples, 'tds', opt)} secs={r.secs} />
    </div>
  )
}
