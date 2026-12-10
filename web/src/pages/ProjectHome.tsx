import { useCallback, useEffect, useState } from 'react'
import { deferDelete } from '../lib/undo'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { Markdown } from '../components/Markdown'
import { MenuItem, Popover, usePop } from '../components/Popover'
import { Face } from '../components/Face'
import { PERSONAS } from '../lib/agents'
import { IconGlyph } from '../components/IconPicker'
import type { PageDoc, PageFull, Task } from '../lib/types'
import { PageEditor } from './Page'

/** A project's home, as in the approved design: properties, the owner's Priorities,
 *  "Where it stands" (kept by the agent), the page body, sub-pages and, for work, Meetings. */
export interface Meeting { id: string; title: string; date?: string; url?: string; source?: string; summary: string; status: 'reading' | 'ready' | 'failed'; problem?: string }
export interface Home {
  priorities: string; standing: string; 'standing-by'?: string; 'standing-at'?: string
  markdown: string; pages: PageDoc[]; meetings: Meeting[]
}

export function useProjectHome(id: string) {
  const { state } = useWS()
  const [home, setHome] = useState<Home | null>(null)
  const load = useCallback(() => api<Home>('GET', `/projects/${id}/home`).then(setHome).catch(() => setHome(null)), [id])
  // Reload whenever Things changes (an agent may have updated the home).
  useEffect(() => { load() }, [load, state])
  return { home, load }
}

const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'c-green' }, ongoing: { label: 'Ongoing', cls: 'c-blue' }, paused: { label: 'Paused', cls: 'c-gray' }
}

function ago(iso?: string) {
  if (!iso) return ''
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 60 * 24) return `${Math.round(m / 60)} hours ago`
  const d = Math.round(m / 1440)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export function ProjectProps({ p }: { p: Task }) {
  const { refresh } = useWS()
  const [sAnchor, openS, closeS] = usePop()
  const [aAnchor, openA, closeA] = usePop()
  const status = p['project-status'] ?? 'active'
  const set = async (body: Record<string, unknown>) => { await api('PATCH', `/tasks/${p.id}`, body); refresh() }
  const updated = p.modified ? new Date(p.modified) : null
  const today = new Date().toDateString() === updated?.toDateString()
  return (
    <div className="xprops">
      <div className="xprop"><span className="k">◎ Status</span>
        <button className="v" onClick={e => openS(e.currentTarget)}><span className={`xpill ${STATUS[status].cls}`}>{STATUS[status].label}</span></button>
        {sAnchor && <Popover anchor={sAnchor} onClose={closeS}>
          {Object.entries(STATUS).map(([k, s]) => <MenuItem key={k} checked={k === status} onClick={() => { closeS(); set({ status: k }) }}>{s.label}</MenuItem>)}
        </Popover>}
      </div>
      <div className="xprop"><span className="k">◉ Agent</span>
        <button className="v" onClick={e => openA(e.currentTarget)}>{p.agent ? <><Face who={p.agent} size="s" /> {p.agent}</> : <span className="muted">Empty</span>}</button>
        {aAnchor && <Popover anchor={aAnchor} onClose={closeA}>
          {PERSONAS.map(a => <MenuItem key={a} checked={p.agent === a} onClick={() => { closeA(); set({ agent: a }) }}><Face who={a} size="s" /> {a}</MenuItem>)}
          <div className="mdiv" />
          <MenuItem onClick={() => { closeA(); set({ agent: '' }) }}>No agent</MenuItem>
        </Popover>}
      </div>
      {p.repo && <div className="xprop"><span className="k">⌘ Code</span><span className="v static" title={p.repo}>Linked</span></div>}
      {updated && <div className="xprop"><span className="k">◷ Updated</span><span className="v static">{today ? 'Today' : updated.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></div>}
    </div>
  )
}

/** Click to edit Markdown in place; shows formatted otherwise. */
function EditableMarkdown({ text, placeholder, onSave, className }: { text: string; placeholder: string; onSave: (v: string) => Promise<void>; className?: string }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(text)
  useEffect(() => { if (!editing) setV(text) }, [text, editing])
  if (!editing) return (
    <div className={`blocks ${className ?? ''}`} onClick={() => setEditing(true)} style={{ cursor: 'text', minHeight: 24 }}>
      {text.trim() ? <Markdown text={text} /> : <div className="muted">{placeholder}</div>}
    </div>
  )
  return (
    <textarea autoFocus className={`notes-area ${className ?? ''}`} value={v} placeholder={placeholder}
      ref={el => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }}
      onChange={e => { setV(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px' }}
      onKeyDown={e => { if (e.key === 'Escape') { setV(text); setEditing(false) } }}
      onBlur={async () => { setEditing(false); if (v !== text) await onSave(v) }} />
  )
}

export function ProjectHomeTop({ p, home, reload }: { p: Task; home: Home; reload: () => void }) {
  const save = (body: Record<string, unknown>) => api('PATCH', `/projects/${p.id}/home`, body).then(reload)
  const by = home['standing-by'] || p.agent
  return (
    <>
      <div className="callout xprio">
        <span className="emo">📌</span>
        <div className="body">
          <div className="xprio-h">Priorities</div>
          <EditableMarkdown text={home.priorities} placeholder="What matters most here? Agents read this first."
            onSave={v => save({ priorities: v })} />
        </div>
      </div>
      {home.standing.trim() && (
        <div className="xstand">
          <EditableMarkdown text={home.standing} placeholder="" onSave={v => save({ standing: v, agent: 'You' })} />
          <div className="xstand-cap">Where it stands{by ? <> · kept by {by}</> : null}{home['standing-at'] ? <> · updated {ago(home['standing-at'])}</> : null}</div>
        </div>
      )}
      <ProjectBody id={p.id} />
    </>
  )
}

/** The project's own page body, in the same block editor as any page (sub-pages, @agents, /commands). */
function ProjectBody({ id }: { id: string }) {
  const [full, setFull] = useState<PageFull | null>(null)
  useEffect(() => { api<PageFull>('GET', `/pages/${id}`).then(setFull, () => setFull(null)) }, [id])
  if (!full) return null
  return <div className="xproj-body"><PageEditor key={full.id} page={full} locked={false} /></div>
}

export function SubPages({ p, pages }: { p: Task; pages: PageDoc[] }) {
  const { nav, refresh, state } = useWS()
  const section = state.areas.find(a => a.id === p['area-id'])?.section === 'work' ? 'work' : 'private'
  return (
    <div className="xsubpages">
      {pages.sort((a, b) => a.index - b.index).map(pg => (
        <button key={pg.id} className="xsubpage" onClick={() => nav('page:' + pg.id)}>
          <span className="ic"><IconGlyph icon={pg.icon} size={18} /></span><span className="u">{pg.title || 'Untitled'}</span>
        </button>
      ))}
      <button className="xsubpage muted" onClick={async () => {
        const made = await api<{ id: string }>('POST', '/pages', { title: '', parent: p.id, section }); refresh(); nav('page:' + made.id)
      }}><span className="ic">＋</span><span>Add a page</span></button>
    </div>
  )
}

/** Meetings, for work projects: paste a Wispr Flow link and the agent fills the row in. */
export function Meetings({ p, meetings, reload }: { p: Task; meetings: Meeting[]; reload: () => void }) {
  const ws = useWS()
  const { state, toast } = ws
  const [link, setLink] = useState('')
  const [gone, setGone] = useState<Set<string>>(new Set())
  const found = (m: Meeting) => state.tasks.filter(t => t.link === 'things4://meeting/' + m.id).length
  const add = async (body: Record<string, unknown>) => {
    await api('POST', `/projects/${p.id}/meetings`, body); setLink(''); reload()
  }
  const day = (d?: string) => d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''
  return (
    <div className="db xmeet">
      <div className="db-title">🎙 Meetings</div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Date</th><th>Meeting</th><th>Source</th><th>Summary</th><th>Tasks</th><th /></tr></thead>
          <tbody>
            {meetings.filter(m => !gone.has(m.id)).map(m => (
              <tr key={m.id} className={m.status !== 'ready' ? 'muted' : ''}>
                <td>{day(m.date)}</td>
                <td><b>{m.title || (m.status === 'reading' ? 'Reading the link…' : 'Untitled')}</b></td>
                <td>{m.url ? <a href={m.url} target="_blank" rel="noreferrer">{m.source || 'Link'}</a> : m.source || ''}</td>
                <td className="wrap">{m.status === 'failed' ? <span className="xbad">{m.problem || 'Couldn’t open the link'}</span> : m.summary}</td>
                <td>{found(m) || ''}</td>
                <td className="xrowdel"><button title="Delete meeting" onClick={() => deferDelete(ws, `Deleted “${m.title || 'Untitled'}”`,
                  g => setGone(s => { const n = new Set(s); if (g) n.add(m.id); else n.delete(m.id); return n }),
                  async () => { await api('DELETE', `/meetings/${m.id}`); reload() })}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="xmeet-add">
        <span>＋</span>
        <input value={link} placeholder="Paste a Wispr Flow link, or type a meeting name and press Return"
          onChange={e => setLink(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || !link.trim()) return
            const v = link.trim()
            if (/^https?:\/\//.test(v)) { add({ url: v }); toast(`${p.agent || 'Your agent'} will read the meeting and fill it in.`) }
            else add({ title: v, date: state.today, status: 'ready' })
          }} />
      </div>
    </div>
  )
}
