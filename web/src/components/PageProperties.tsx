import { JOURNAL } from '../lib/features'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { parseDayKey } from '../lib/affine/day'
import { fuzzyMatch } from '../lib/affine/fuzzy-match'
import type { PageDoc, PagePropDef, PageProps } from '../lib/types'
import { MenuItem, Popover, usePop } from './Popover'
import { TagPill } from './TaskRow'
import '../styles/affine.css'

// Page properties under the title, adapted from AFFiNE's doc properties ("Info") panel (MIT; see
// THIRD_PARTY_NOTICES.md): tags (shared with to-dos' tags and their colours), the day a journal
// page is for, and custom properties defined once for the whole workspace (AFFiNE's workspace
// properties: text, number, checkbox, date, link). A property shows on a page once it has a
// value there, or right after you add it.

const TYPES: [PagePropDef['type'], string, string][] = [
  ['text', 'Text', 'Aa'], ['number', 'Number', '#'], ['checkbox', 'Checkbox', '☑'], ['date', 'Date', '▦'], ['url', 'Link', '↗']
]
const ICON: Record<string, string> = Object.fromEntries(TYPES.map(t => [t[0], t[2]]))

export const propDefs = (meta: Record<string, unknown>) => (Array.isArray(meta.pageProps) ? meta.pageProps as PagePropDef[] : [])

/** Every tag in use: to-dos' and pages'. */
export function useAllTags() {
  const { state } = useWS()
  return useMemo(() => {
    const out = new Map<string, string>()
    for (const t of state.tags) out.set(t.name.toLowerCase(), t.name)
    for (const p of state.pages) for (const t of p.props?.tags ?? []) if (!out.has(t.toLowerCase())) out.set(t.toLowerCase(), t)
    return [...out.values()].sort((a, b) => a.localeCompare(b))
  }, [state.tags, state.pages])
}

export function PageProperties({ page, locked, adding, onAdded }: { page: PageDoc; locked: boolean; adding: boolean; onAdded: () => void }) {
  const { state, refresh, toast, nav } = useWS()
  const props: PageProps = page.props ?? {}
  const defs = propDefs(state.meta)
  const [shown, setShown] = useState<string[]>([])
  const [addAnchor, openAdd, closeAdd] = usePop()
  const save = async (patch: PageProps | Record<string, unknown>) => {
    try { await api('PATCH', `/pages/${page.id}`, { props: patch }); refresh() } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save that') }
  }
  const custom = props.custom ?? {}
  const visible = defs.filter(d => custom[d.id] !== undefined || shown.includes(d.id))
  const showTags = (props.tags?.length ?? 0) > 0 || shown.includes('tags')
  const any = showTags || !!(JOURNAL && props.journal) || visible.length > 0

  const addProp = async (type: PagePropDef['type'] | 'tags', existing?: PagePropDef) => {
    closeAdd(); onAdded()
    if (type === 'tags') { setShown(s => [...s, 'tags']); return }
    const def = existing ?? { id: 'p' + Math.random().toString(36).slice(2, 9), name: TYPES.find(t => t[0] === type)![1], type }
    if (!existing) { await api('PATCH', '/ui/meta', { pageProps: [...defs, def] }); refresh() }
    setShown(s => [...s, def.id])
  }
  // "Add a property" by the title opens the menu here.
  const addRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (adding && addRef.current) openAdd(addRef.current) }, [adding]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!any && !adding && !addAnchor) return null
  return (
    <div className="xprops" data-page={page.id}>
      {(JOURNAL && props.journal) && (
        <div className="xprop">
          <div className="k"><i>▦</i>Journal</div>
          <div className="v"><button className="xprop-link" onClick={() => nav('journal:' + props.journal)}>
            {parseDayKey(props.journal)?.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) ?? props.journal}
          </button></div>
        </div>
      )}
      {showTags && <TagsRow tags={props.tags ?? []} locked={locked} onChange={tags => save({ tags })} />}
      {visible.map(d => (
        <CustomRow key={d.id} def={d} value={custom[d.id]} locked={locked} defs={defs}
          onChange={v => save({ custom: { [d.id]: v === undefined ? null : v } })} />
      ))}
      {!locked && (
        <button ref={addRef} className="xprops-add" onClick={e => openAdd(e.currentTarget)}>＋ Add a property</button>
      )}
      {addAnchor && (
        <AddMenu anchor={addAnchor} defs={defs.filter(d => !visible.includes(d))} hasTags={showTags} onPick={addProp}
          onClose={() => { closeAdd(); onAdded() }} />
      )}
    </div>
  )
}

function AddMenu({ anchor, defs, hasTags, onPick, onClose }: {
  anchor: HTMLElement; defs: PagePropDef[]; hasTags: boolean; onPick: (t: PagePropDef['type'] | 'tags', d?: PagePropDef) => void; onClose: () => void
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} width={240}>
      {(!hasTags || defs.length > 0) && <div className="ph">Add</div>}
      {!hasTags && <MenuItem onClick={() => onPick('tags')}><i className="ti">#</i>Tags</MenuItem>}
      {defs.map(d => <MenuItem key={d.id} onClick={() => onPick(d.type, d)}><i className="ti">{ICON[d.type]}</i>{d.name}</MenuItem>)}
      <div className="ph">New property</div>
      {TYPES.map(([t, label, ic]) => <MenuItem key={t} onClick={() => onPick(t)}><i className="ti">{ic}</i>{label}</MenuItem>)}
    </Popover>
  )
}

function TagsRow({ tags, locked, onChange }: { tags: string[]; locked: boolean; onChange: (tags: string[]) => void }) {
  const [anchor, open, close] = usePop()
  return (
    <div className="xprop">
      <div className="k"><i>#</i>Tags</div>
      <div className="v">
        <button className="xprop-tags" disabled={locked} onClick={e => open(e.currentTarget)}>
          {tags.length ? tags.map(t => <TagPill key={t} name={t} />) : <span className="ph">Empty</span>}
        </button>
        {anchor && <TagPicker anchor={anchor} tags={tags} onClose={close} onChange={onChange} />}
      </div>
    </div>
  )
}

export function TagPicker({ anchor, tags, onChange, onClose }: { anchor: HTMLElement; tags: string[]; onChange: (t: string[]) => void; onClose: () => void }) {
  const all = useAllTags()
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(tags)
  const query = q.trim()
  // AFFiNE's fuzzy match: "fin" finds Finance, "wrt" finds Writing.
  const list = all.filter(t => !query || fuzzyMatch(t, query))
  const has = (t: string) => picked.some(x => x.toLowerCase() === t.toLowerCase())
  const toggle = (t: string) => { const next = has(t) ? picked.filter(x => x.toLowerCase() !== t.toLowerCase()) : [...picked, t]; setPicked(next); onChange(next) }
  return (
    <Popover anchor={anchor} onClose={onClose} width={260}>
      <input className="xdb-search" autoFocus placeholder="Find or create a tag…" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && query) { e.preventDefault(); toggle(list.find(t => t.toLowerCase() === query.toLowerCase()) ?? list[0] ?? query); setQ('') }
          if (e.key === 'Backspace' && !q && picked.length) toggle(picked[picked.length - 1])
        }} />
      <div className="xdb-plist">
        {list.map(t => <MenuItem key={t} checked={has(t)} onClick={() => toggle(t)}><TagPill name={t} /></MenuItem>)}
        {query && !all.some(t => t.toLowerCase() === query.toLowerCase()) && <MenuItem onClick={() => { toggle(query); setQ('') }}>Create <TagPill name={query} /></MenuItem>}
        {!list.length && !query && <div className="xdb-note">No tags yet. Type one to make it.</div>}
      </div>
    </Popover>
  )
}

function CustomRow({ def, value, locked, defs, onChange }: { def: PagePropDef; value: unknown; locked: boolean; defs: PagePropDef[]; onChange: (v: unknown) => void }) {
  const { refresh } = useWS()
  const [menu, open, close] = usePop()
  const [name, setName] = useState(def.name)
  const [editing, setEditing] = useState(false)
  const v = value === undefined || value === null ? '' : String(value)
  const saveDefs = async (next: PagePropDef[]) => { await api('PATCH', '/ui/meta', { pageProps: next }); refresh() }
  const rename = () => { close(); if (name.trim() && name !== def.name) void saveDefs(defs.map(d => (d.id === def.id ? { ...d, name: name.trim() } : d))) }
  let body
  if (def.type === 'checkbox') body = <input type="checkbox" className="xdb-check" disabled={locked} checked={value === true} onChange={e => onChange(e.target.checked)} />
  else if (!editing) body = (
    <span className={`xprop-val ${locked ? '' : 'edit'} ${v ? '' : 'ph'}`} onClick={() => { if (!locked) setEditing(true) }}>
      {!v ? 'Empty' : def.type === 'url' ? <a href={v} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{v.replace(/^https?:\/\/(www\.)?/, '')}</a>
        : def.type === 'date' ? (parseDayKey(v)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) ?? v) : v}
    </span>
  )
  else body = (
    <input className="xprop-in" autoFocus defaultValue={v} type={def.type === 'date' ? 'date' : def.type === 'number' ? 'number' : 'text'}
      onBlur={e => { setEditing(false); const raw = e.target.value; const next = def.type === 'number' && raw !== '' ? Number(raw) : raw; if (String(next) !== v) onChange(raw === '' ? undefined : next) }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = v; e.currentTarget.blur() } }} />
  )
  return (
    <div className="xprop" data-prop={def.id}>
      <button className="k" disabled={locked} onClick={e => open(e.currentTarget)}><i>{ICON[def.type]}</i>{def.name}</button>
      <div className="v">{body}</div>
      {menu && (
        <Popover anchor={menu} onClose={rename} width={230}>
          <div className="xdb-colpop">
            <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') rename() }} />
          </div>
          {v && <MenuItem onClick={() => { close(); onChange(undefined) }}><i className="ti">⌫</i>Clear on this page</MenuItem>}
          <MenuItem onClick={() => { close(); if (window.confirm(`Delete the “${def.name}” property from every page?`)) void saveDefs(defs.filter(d => d.id !== def.id)) }}><i className="ti">🗑</i>Delete property</MenuItem>
        </Popover>
      )}
    </div>
  )
}
