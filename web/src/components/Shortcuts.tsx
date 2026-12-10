import { useEffect, useState } from 'react'
import { SHORTCUTS } from '../lib/shortcuts'

/** ⌘/ (and Help › Keyboard Shortcuts): every shortcut, grouped, with a filter. */
export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  const needle = q.trim().toLowerCase()
  const groups = SHORTCUTS.map(g => ({ ...g, items: g.items.filter(s => !needle || s.label.toLowerCase().includes(needle) || s.keys.toLowerCase().includes(needle) || g.title.toLowerCase().includes(needle)) }))
    .filter(g => g.items.length)
  return (
    <div className="tveil on" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="tmodal xkeys" role="dialog" aria-label="Keyboard shortcuts">
        <div className="xkeys-head">
          <b>Keyboard shortcuts</b>
          <input autoFocus value={q} placeholder="Filter…" onChange={e => setQ(e.target.value)} />
          <button className="xkeys-x" title="Close (Esc)" onClick={onClose}>×</button>
        </div>
        <div className="xkeys-body">
          {groups.map(g => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              {g.items.map(s => (
                <div key={g.title + s.keys + s.label} className="xkeys-row"><span>{s.label}</span><kbd>{s.keys}</kbd></div>
              ))}
            </section>
          ))}
          {!groups.length && <div className="xempty-mini">No shortcut matches “{q}”.</div>}
        </div>
      </div>
    </div>
  )
}
