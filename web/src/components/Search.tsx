import { useEffect, useMemo, useState } from 'react'
import { nativeAction } from '../lib/api'
import { IconGlyph } from './IconPicker'
import { useWS } from '../lib/context'

type Hit = { key: string; icon: string; label: string; detail?: string; go: () => void }

/** ⌘K: pages, projects, areas, tags, to-dos, and commands like Plan My Day. */
export function Search({ onClose }: { onClose: () => void }) {
  const { state, nav, openPeek } = useWS()
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const hits = useMemo<Hit[]>(() => {
    const go = (fn: () => void) => () => { onClose(); fn() }
    const base: Hit[] = [
      { key: 'home', icon: '🏠', label: 'Home', go: go(() => nav('home')) },
      { key: 'brief', icon: '📰', label: 'Today’s brief', go: go(() => nav('brief')) },
      { key: 'inbox', icon: '📥', label: 'Inbox', go: go(() => nav('inbox')) },
      { key: 'tasks', icon: '🗂️', label: 'Tasks', go: go(() => nav('tasks')) },
      { key: 'upcoming', icon: '📅', label: 'Upcoming', go: go(() => nav('upcoming')) },
      { key: 'scratchpad', icon: '📝', label: 'Scratchpad', go: go(() => nav('scratchpad')) },
      { key: 'ideas', icon: '💡', label: 'Ideas', go: go(() => nav('ideas')) },
      { key: 'plan', icon: '☀️', label: 'Plan My Day', detail: 'Command', go: go(() => nativeAction('planDay')) },
      { key: 'shutdown', icon: '🌙', label: 'Shut Down the Day', detail: 'Command', go: go(() => nativeAction('shutdown')) },
      { key: 'review', icon: '✅', label: 'Weekly Review', detail: 'Command', go: go(() => nativeAction('review')) },
      { key: 'quick', icon: '➕', label: 'Quick Entry', detail: 'Command', go: go(() => nativeAction('quickEntry')) },
      ...state.pages.map(p => ({ key: 'page:' + p.id, icon: p.icon || '', label: p.title || 'Untitled', detail: 'Page', go: go(() => nav('page:' + p.id)) })),
      ...state.areas.map(a => ({ key: a.id, icon: '📂', label: a.title, detail: 'Area', go: go(() => nav('area:' + a.id)) })),
      ...state.tasks.filter(t => t.type === 'project' && t.status === 'open').map(p => ({ key: p.id, icon: '◔', label: p.title, detail: 'Project', go: go(() => nav('project:' + p.id)) })),
      ...state.tags.map(t => ({ key: 'tag:' + t.name, icon: '🏷️', label: t.name, detail: 'Tag', go: go(() => nav('tag:' + t.name)) }))
    ]
    const needle = q.trim().toLowerCase()
    if (!needle) return base.slice(0, 11)
    const todos: Hit[] = state.tasks.filter(t => (t.type === 'to-do' || t.type === 'idea') && t.status !== 'trashed' &&
      (t.title.toLowerCase().includes(needle) || t.notes.toLowerCase().includes(needle) || t.tags.some(x => x.toLowerCase().includes(needle))))
      .slice(0, 30).map(t => ({ key: t.id, icon: t.status === 'open' ? '○' : '✓', label: t.title, detail: t.project?.title ?? t.area?.title ?? t.list, go: go(() => openPeek(t.id)) }))
    return [...base.filter(h => h.label.toLowerCase().includes(needle)), ...todos]
  }, [q, state, nav, openPeek, onClose])

  useEffect(() => setI(0), [q])

  return (
    <div className="tveil on" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="tmodal tfind">
        <input autoFocus value={q} placeholder="Search pages, to-dos, or run a command…" onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'ArrowDown') { e.preventDefault(); setI(x => Math.min(hits.length - 1, x + 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(0, x - 1)) }
            if (e.key === 'Enter') hits[i]?.go()
          }} />
        <div className="res search-res">
          {hits.map((h, n) => (
            <button key={h.key} className={`mi ${n === i ? 'on' : ''}`} onMouseEnter={() => setI(n)} onClick={h.go}>
              <span style={{ width: 20, display: 'grid', placeItems: 'center' }}><IconGlyph icon={h.icon} size={16} /></span>
              <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.label}</span>
              {h.detail && <span className="muted" style={{ fontSize: 12.5 }}>{h.detail}</span>}
            </button>
          ))}
          {!hits.length && <div className="muted" style={{ padding: '10px 18px' }}>No results.</div>}
        </div>
      </div>
    </div>
  )
}
