import { Activity } from '@/components/Activity'
import { WaterTests } from '@/components/WaterTests'
import { WeekSummary } from '@/components/WeekSummary'
import { PageHeader } from '@/components/PageHeader'
import { toUnit, unitLabel, usePrefs } from '@/lib/prefs'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'
import { RangePicker, SeriesChart } from '@/components/history'
import { fitted, Loading } from '@/components/bits'
import { api } from '@/lib/api'
import { tempLimits } from '@/lib/band'
import { RANGES, chartModel, customRange, toCsv, type RangeId } from '@/lib/chart'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

function download(name: string, text: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url)
}

export function History() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const custom = params.get('range') === 'custom', preset = RANGES.find((x) => x.id === params.get('range')) ?? RANGES.find((x) => x.id === '24h')!
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const from = params.get('from') ?? iso(new Date(Date.now() - 6 * 86400_000)), to = params.get('to') ?? iso(new Date())
  const picked = custom ? customRange(from, to, Math.floor(Date.now() / 1000)) : null
  const range = custom ? 'custom' as const : preset.id, r = picked ?? preset
  const [prefs] = usePrefs()
  const setRange = (id: RangeId | 'custom') => setParams(id === 'custom' ? { range: id, from, to } : { range: id }, { replace: true })
  const tank = useQuery({ queryKey: ['tank', id], queryFn: () => api.state(id) })
  const rules = useQuery({ queryKey: ['rules'], queryFn: api.rules }), fired = useQuery({ queryKey: ['events', id, 'alert_fired'], queryFn: () => api.events(id, 'alert_fired', 100) })
  const q = useQuery({ queryKey: ['history', id, range, picked?.from, picked?.to], queryFn: () => (picked ? api.history(id, picked.from, picked.step, picked.to) : api.history(id, Math.floor(Date.now() / 1000) - preset.secs, preset.step)), refetchInterval: 60_000, placeholderData: keepPreviousData })
  const notes = useQuery({ queryKey: ['events', id, 'note'], queryFn: () => api.events(id, 'note', 200) })
  if (q.isPending) return <Loading as="history" />
  if (q.error && !q.data) return <p role="alert" className="text-destructive">Could not load history: {q.error.message}</p>
  const now = Math.floor(Date.now() / 1000), lim = tempLimits(rules.data?.rules ?? [], id)
  const opt = { from: picked?.from ?? now - r.secs, to: picked?.to ?? now, step: r.step, w: 300, h: 100, notes: (notes.data?.events ?? []).map((e) => Date.parse(e.t) / 1000), marks: (fired.data?.events ?? []).map((e) => Date.parse(e.t) / 1000) }
  if (tank.data && !fitted(tank.data.state?.sensors, 'water_temp') && !fitted(tank.data.state?.sensors, 'tds')) return (
    <div className="flex flex-col gap-6">
      <PageHeader title="History">{tank.data.name ?? id} has no water sensors, so there is nothing to chart. This is what it has been doing.</PageHeader>
      <WaterTests notes={notes.data?.events ?? []} />
      <WeekSummary id={id} />
      <Activity id={id} />
    </div>
  )
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="History">{tank.data?.name ?? id}, averaged over {Math.round(r.step / 60)} minutes.</PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={setRange} />
        <Button variant="outline" size="lg" disabled={q.isPlaceholderData || !q.data.samples.length} onClick={() => download(`${id}-${iso(new Date())}.csv`, toCsv(q.data.samples, prefs.unit))}><Download aria-hidden />Download CSV</Button>
      </div>
      {custom && (
        <div className="flex flex-wrap items-end gap-3">
          {([['from', 'From', from], ['to', 'To', to]] as const).map(([k, label, v]) => (
            <label key={k} className="flex flex-col gap-1.5 text-sm text-muted-foreground">{label}
              <Input type="date" value={v} max={iso(new Date())} onChange={(e) => setParams({ range: 'custom', from, to, [k]: e.target.value }, { replace: true })} className="h-11 w-44 font-mono text-foreground" />
            </label>
          ))}
          {!picked && <p role="alert" className="text-sm text-destructive">Choose a start date on or before the end date.</p>}
        </div>
      )}
      {fitted(tank.data?.state?.sensors, 'water_temp') && (
      <SeriesChart title="Water temperature" unit={unitLabel(prefs.unit)} model={chartModel(q.data.samples.map((x) => ({ ...x, water_temp: x.water_temp == null ? null : toUnit(x.water_temp, prefs.unit) })), 'water_temp', { ...opt, lines: lim ? [lim.min, lim.max].map((c) => toUnit(c, prefs.unit)) : [] })} secs={r.secs}
        limitLabels={lim ? [`Alert limits ${toUnit(lim.min, prefs.unit).toFixed(1)} to ${toUnit(lim.max, prefs.unit).toFixed(1)} ${unitLabel(prefs.unit)}`] : []} />
      )}
      {fitted(tank.data?.state?.sensors, 'tds') && <SeriesChart title="TDS" unit="ppm" model={chartModel(q.data.samples, 'tds', opt)} secs={r.secs} />}
      <WaterTests notes={notes.data?.events ?? []} />
    </div>
  )
}
