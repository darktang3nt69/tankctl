/** Find a tank by name, id or status: from the top bar, or with / or Ctrl+K on a keyboard. */
import { Search } from 'lucide-react'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { readings } from '@/components/bits'
import { StatusBadge } from '@/components/StatusBadge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { findTanks } from '@/lib/find'
import { useTanks } from '@/lib/live-provider'
import { usePrefs } from '@/lib/prefs'
import { connectivity } from '@/lib/status'
import { cn } from '@/lib/utils'

const MOST = 30
const typing = (e: EventTarget | null) => e instanceof HTMLElement && (e.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName))

function Results({ onPick }: { onPick: (id: string) => void }) {
  const tanks = Object.values(useTanks().data ?? {}), [prefs] = usePrefs(), list = useId(), now = Date.now() / 1000
  const [text, setText] = useState(''), [at, setAt] = useState(0)
  const found = findTanks(tanks, text, now), shown = found.slice(0, MOST), chosen = Math.min(at, shown.length - 1)
  const key = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step && shown.length) {
      e.preventDefault()
      const next = (chosen + step + shown.length) % shown.length
      setAt(next); document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && shown[chosen]) { e.preventDefault(); onPick(shown[chosen].id) }
  }
  return (
    <>
      <Input autoFocus type="search" role="combobox" aria-label="Tank name, id or status" aria-expanded aria-controls={list} aria-activedescendant={shown.length ? `${list}-${chosen}` : undefined} autoComplete="off" spellCheck={false} enterKeyHint="go"
        placeholder="Name, id or status" className="h-11" value={text} onChange={(e) => { setText(e.target.value); setAt(0) }} onKeyDown={key} />
      <ul id={list} role="listbox" aria-label="Tanks" className="-mx-2 h-[min(22rem,45dvh)] overflow-y-auto overscroll-contain">
        {shown.map((t, i) => {
          const temp = readings(t.state?.sensors, prefs.unit).find((r) => r.key === 'temp')
          return (
            <li key={t.id} id={`${list}-${i}`} role="option" aria-selected={i === chosen} onClick={() => onPick(t.id)} onPointerMove={() => setAt(i)} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1', i === chosen && 'bg-muted')}>
              <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
              {t.state && temp && <span className="font-mono text-muted-foreground">{temp.value} {temp.unit}</span>}
              <StatusBadge conn={connectivity(t, now)} />
            </li>
          )
        })}
      </ul>
      <p role="status" className="text-muted-foreground">{found.length === 0 ? 'No tank matches.' : found.length > MOST ? `First ${MOST} of ${found.length}. Type more to narrow it down.` : `${found.length} ${found.length === 1 ? 'tank' : 'tanks'}`}</p>
    </>
  )
}

export function TankSearch() {
  const [open, setOpen] = useState(false), go = useNavigate()
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (!(e.key === '/' && !typing(e.target)) && !(e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) return
      if (document.querySelector('[role="dialog"], [inert] #main')) return           // something else is asking, or the session has expired
      e.preventDefault(); setOpen(true)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label="Search tanks" aria-keyshortcuts="/ Control+K" onClick={() => setOpen(true)}
        className="press flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60 md:h-9 md:w-56 md:justify-start md:border md:border-input md:px-3">
        <Search className="size-5 md:size-4" aria-hidden /><span className="hidden md:inline">Search tanks</span><kbd className="ml-auto hidden rounded border px-1.5 font-mono text-xs md:inline" aria-hidden>/</kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Find a tank</DialogTitle><DialogDescription className="sr-only">Type, then pick a tank to open it.</DialogDescription></DialogHeader>
          <Results onPick={(id) => { setOpen(false); go(`/tanks/${id}`) }} />
        </DialogContent>
      </Dialog>
    </>
  )
}
