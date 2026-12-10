import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { PERSONAS } from '../lib/agents'
import { Face } from './Face'
import { MenuItem, Popover, usePop } from './Popover'
import { PageEditor } from '../pages/Page'
import type { PageFull } from '../lib/types'

// Databases on a page, as in Notion: a table with your own columns that you and your agents fill in.
// Agents write through the API (Career adds a flight, marks a document Done); each row shows who
// touched it last and when, so you can see what moved.

type ColType = 'text' | 'status' | 'select' | 'date' | 'number' | 'checkbox' | 'url' | 'person'
interface Option { name: string; color: string }
interface Column { id: string; name: string; type: ColType; options?: Option[] }
interface Row { id: string; values: Record<string, unknown>; modified: number; 'modified-by'?: string; 'has-page'?: boolean }
export interface DB { id: string; 'page-id': string; title: string; columns: Column[]; rows: Row[]; modified: number; 'modified-by'?: string }

const TYPES: [ColType, string, string][] = [
  ['text', 'Text', 'Aa'], ['status', 'Status', '◐'], ['select', 'Select', '⌄'], ['date', 'Date', '▦'],
  ['number', 'Number', '#'], ['checkbox', 'Checkbox', '☑'], ['url', 'Link', '↗'], ['person', 'Person', '◉']
]
const COLORS = ['gray', 'blue', 'yellow', 'green', 'orange', 'red', 'purple', 'pink', 'brown']
const fmtDay = (d: string) => { const x = new Date(d.slice(0, 10) + 'T12:00:00'); return isNaN(+x) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) }
const since = (s: number) => ago(new Date(s * 1000).toISOString())
const str = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v))

/** Every database on this page, under the page body; refetched whenever the workspace changes. */
export function PageDatabases({ pageId, locked }: { pageId: string; locked: boolean }) {
  const { state } = useWS()
  // Whose page this is: the nearest parent named after an agent (Career › Bank of America → Career).
  const owner = (() => {
    let p = state.pages.find(x => x.id === pageId)
    const top = p
    for (let i = 0; p && i < 20; i++) {
      const hit = PERSONAS.find(n => n.toLowerCase() === (p!.title ?? '').toLowerCase())
      if (hit) return hit
      p = state.pages.find(x => x.id === p!.parent)
    }
    return top?.section === 'work' ? 'Work' : PERSONAS[0]
  })()
  const pageTitle = state.pages.find(x => x.id === pageId)?.title || 'Untitled'
  const [dbs, setDbs] = useState<DB[]>([])
  useEffect(() => {
    let live = true
    api<{ id: string }[]>('GET', `/databases?page=${encodeURIComponent(pageId)}`)
      .then(list => Promise.all(list.map(d => api<DB>('GET', `/databases/${d.id}`))))
      .then(full => { if (live) setDbs(full) }, () => {})
    return () => { live = false }
  }, [pageId, state])
  if (!dbs.length) return null
  return <div className="xdbs">{dbs.map(d => <Database key={d.id} db={d} locked={locked} owner={owner} pageTitle={pageTitle} onChange={next => setDbs(x => x.map(y => (y.id === next.id ? next : y)))} />)}</div>
}

function Database({ db, locked, owner, pageTitle, onChange }: { db: DB; locked: boolean; owner: string; pageTitle: string; onChange: (db: DB) => void }) {
  const { refresh, toast } = useWS()
  const [menu, openMenu, closeMenu] = usePop()
  const [openRow, setOpenRow] = useState<string | null>(null)
  const call = async <T,>(method: string, path: string, body?: unknown) => {
    try { const r = await api<T>(method, `/databases/${db.id}${path}`, body); return r } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save that'); return null }
  }
  const reload = async () => { const d = await call<DB>('GET', ''); if (d) onChange(d) }
  const setCell = async (row: Row, col: Column, value: unknown) => {
    onChange({ ...db, rows: db.rows.map(r => (r.id === row.id ? { ...r, values: { ...r.values, [col.id]: value }, modified: Date.now() / 1000, 'modified-by': undefined } : r)) })
    await call('PATCH', `/rows/${row.id}`, { values: { [col.id]: value === '' ? null : value } }); refresh()
  }
  const addRow = async (open = false) => {
    const made = await call<Row>('POST', '/rows', { values: {} }); await reload(); refresh()
    if (open && made?.id) setOpenRow(made.id)
  }
  const setColumns = async (columns: Column[]) => { onChange({ ...db, columns }); await call('PATCH', '', { columns }); await reload() }
  const done = db.columns.find(c => c.type === 'status')
  const count = done ? db.rows.filter(r => /done|complete/i.test(str(r.values[done.id]))).length : null

  return (
    <div className="xdb">
      <div className="xdb-head">
        <input className="xdb-title" defaultValue={db.title} placeholder="Untitled database" disabled={locked}
          onBlur={e => { if (e.target.value !== db.title) call('PATCH', '', { title: e.target.value }).then(reload) }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        <span className="xdb-meta">
          {count !== null && db.rows.length > 0 && <>{count} of {db.rows.length} done · </>}
          {db['modified-by'] && <Face who={db['modified-by']} size="s" />}
          {db['modified-by'] ? `${db['modified-by']} updated ${since(db.modified)}` : `Updated ${since(db.modified)}`}
        </span>
        {!locked && <button className="xdb-more" title="Database options" onClick={e => openMenu(e.currentTarget)}>⋯</button>}
        {!locked && <button className="xdb-new" onClick={() => addRow(true)}>New</button>}
      </div>
      <div className="xdb-scroll">
        <table className="xdb-table">
          <thead>
            <tr>
              {db.columns.map(c => <ColumnHead key={c.id} col={c} locked={locked} cols={db.columns} onColumns={setColumns} />)}
              {!locked && <th className="add"><button title="Add a column" onClick={() => setColumns([...db.columns, { id: 'c' + Math.random().toString(36).slice(2, 10), name: `Column ${db.columns.length + 1}`, type: 'text' }])}>+</button></th>}
              <th className="who">Updated</th>
            </tr>
          </thead>
          <tbody>
            {db.rows.map(r => (
              <tr key={r.id}>
                {db.columns.map((c, i) => (
                  <td key={c.id} className={`t-${c.type} ${i === 0 ? 'first' : ''}`}>
                    {i === 0 ? (
                      <div className="xdb-firstin">
                        {r['has-page'] && <span className="xdb-doc" title="Has notes">▤</span>}
                        <Cell col={c} value={r.values[c.id]} locked={locked} onSet={v => setCell(r, c, v)} />
                        <button className="xdb-open" title="Open as a page" onClick={() => setOpenRow(r.id)}>Open</button>
                      </div>
                    ) : <Cell col={c} value={r.values[c.id]} locked={locked} onSet={v => setCell(r, c, v)} />}
                  </td>
                ))}
                {!locked && <td className="add" />}
                <td className="who"><div className="whoin">
                  {r['modified-by'] && <Face who={r['modified-by']} size="s" title={r['modified-by']} />}<span>{since(r.modified)}</span>
                  {!locked && <button className="xdb-del" title="Delete row" onClick={async () => { await call('DELETE', `/rows/${r.id}`); await reload(); refresh() }}>×</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!locked && <button className="xdb-add" onClick={() => addRow()}>+ New row</button>}
        {!db.rows.length && <div className="xdb-empty">Nothing here yet. Add a row, or ask an agent to fill it in.</div>}
      </div>
      {openRow && db.rows.some(r => r.id === openRow) && (
        <RowPeek db={db} rowId={openRow} locked={locked} onSet={setCell} onClose={() => setOpenRow(null)}
          onMove={d => { const i = db.rows.findIndex(r => r.id === openRow); const n = db.rows[i + d]; if (n) setOpenRow(n.id) }}
          onDelete={async () => { const id = openRow; setOpenRow(null); await call('DELETE', `/rows/${id}`); await reload(); refresh() }} />
      )}
      {menu && (
        <Popover anchor={menu} onClose={closeMenu} width={240}>
          <MenuItem onClick={() => { closeMenu(); window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: owner, text: `Keep the “${db.title || 'Untitled'}” database on my Things 4 page “${pageTitle}” up to date (read it with MAC_DATABASE_READ, change it with MAC_DATABASE_WRITE): ` } })) }}><Face who={owner} size="s" />Ask {owner} to keep it up to date</MenuItem>
          <MenuItem onClick={async () => { closeMenu(); if (window.confirm(`Delete “${db.title || 'this database'}” and its ${db.rows.length} rows?`)) { await call('DELETE', ''); refresh() } }}>Delete database</MenuItem>
        </Popover>
      )}
    </div>
  )
}

function ColumnHead({ col, cols, locked, onColumns }: { col: Column; cols: Column[]; locked: boolean; onColumns: (c: Column[]) => void }) {
  const [anchor, open, close] = usePop()
  const [name, setName] = useState(col.name)
  const [opt, setOpt] = useState('')
  const put = (next: Column) => onColumns(cols.map(c => (c.id === col.id ? next : c)))
  const icon = TYPES.find(t => t[0] === col.type)?.[2] ?? 'Aa'
  return (
    <th>
      <button className="xdb-col" disabled={locked} onClick={e => { setName(col.name); open(e.currentTarget) }}><i>{icon}</i>{col.name}</button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => { if (name.trim() && name !== col.name) put({ ...col, name: name.trim() }); close() }} width={250}>
          <div className="xdb-colpop">
            <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { if (name.trim()) put({ ...col, name: name.trim() }); close() } }} />
            <div className="ph">Type</div>
            {TYPES.map(([t, label, ic]) => (
              <MenuItem key={t} checked={col.type === t} onClick={() => put({ ...col, type: t, options: t === 'status' || t === 'select' ? col.options ?? (t === 'status' ? [{ name: 'Not started', color: 'gray' }, { name: 'In progress', color: 'blue' }, { name: 'Done', color: 'green' }] : []) : col.options })}>
                <i className="ti">{ic}</i>{label}
              </MenuItem>
            ))}
            {(col.type === 'status' || col.type === 'select') && (<>
              <div className="ph">Options</div>
              {(col.options ?? []).map((o, i) => (
                <div key={o.name} className="xdb-opt">
                  <span className={`xdb-pill c-${o.color}`}>{o.name}</span><span className="grow" />
                  <button title="Change colour" onClick={() => put({ ...col, options: col.options!.map((x, j) => (j === i ? { ...x, color: COLORS[(COLORS.indexOf(x.color) + 1) % COLORS.length] } : x)) })}>●</button>
                  <button title="Remove" onClick={() => put({ ...col, options: col.options!.filter((_, j) => j !== i) })}>×</button>
                </div>
              ))}
              <input placeholder="Add an option…" value={opt} onChange={e => setOpt(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && opt.trim()) { put({ ...col, options: [...(col.options ?? []), { name: opt.trim(), color: COLORS[(col.options?.length ?? 0) % COLORS.length] }] }); setOpt('') } }} />
            </>)}
            <div className="sep" />
            {cols.length > 1 && <MenuItem onClick={() => { close(); onColumns(cols.filter(c => c.id !== col.id)) }}>Delete column</MenuItem>}
          </div>
        </Popover>
      )}
    </th>
  )
}

function Cell({ col, value, locked, onSet }: { col: Column; value: unknown; locked: boolean; onSet: (v: unknown) => void }) {
  const [anchor, open, close] = usePop()
  const v = str(value)
  const [editing, setEditing] = useState(false)
  if (col.type === 'checkbox') return <input type="checkbox" className="xdb-check" disabled={locked} checked={value === true || v === 'true'} onChange={e => onSet(e.target.checked)} />
  if (col.type === 'status' || col.type === 'select' || col.type === 'person') {
    const options: Option[] = col.type === 'person' ? ['You', ...PERSONAS].map(p => ({ name: p, color: 'gray' })) : col.options ?? []
    const o = options.find(x => x.name.toLowerCase() === v.toLowerCase())
    return (<>
      <button className="xdb-pick" disabled={locked} onClick={e => open(e.currentTarget)}>
        {v ? (col.type === 'person' ? <span className="xdb-person"><Face who={v} size="s" />{v}</span> : <span className={`xdb-pill c-${o?.color ?? 'gray'} ${col.type === 'status' ? 'st' : ''}`}>{v}</span>) : <span className="ph">Empty</span>}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={close} width={220}>
          {options.map(x => <MenuItem key={x.name} checked={x.name === v} onClick={() => { close(); onSet(x.name) }}>{col.type === 'person' ? <><Face who={x.name} size="s" />{x.name}</> : <span className={`xdb-pill c-${x.color} ${col.type === 'status' ? 'st' : ''}`}>{x.name}</span>}</MenuItem>)}
          {v && <MenuItem onClick={() => { close(); onSet('') }}>Clear</MenuItem>}
        </Popover>
      )}
    </>)
  }
  // Text, numbers, dates and links read as plain text; a click turns the cell into an input (as in Notion).
  const shown = col.type === 'date' && v ? fmtDay(v) : v
  if (!editing) return (
    <span className={`xdb-v ${locked ? '' : 'edit'}`} onClick={() => { if (!locked) setEditing(true) }}>
      {col.type === 'url' && v ? <a href={v} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{v.replace(/^https?:\/\/(www\.)?/, '')}</a> : shown}
    </span>
  )
  return (
    <span className="xdb-in">
      <input autoFocus defaultValue={v} type={col.type === 'date' ? 'date' : col.type === 'number' ? 'number' : 'text'}
        onBlur={e => { setEditing(false); const next = col.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value; if (str(next) !== v) onSet(next) }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = v; e.currentTarget.blur() } }} />
    </span>
  )
}

const TYPE_ICON = Object.fromEntries(TYPES.map(t => [t[0], t[2]])) as Record<ColType, string>

/** A row opened as a page, in a side panel as in Notion: its title (first column), the other
 *  columns as properties, and its own page body that you or an agent can write in. */
function RowPeek({ db, rowId, locked, onSet, onClose, onMove, onDelete }: {
  db: DB; rowId: string; locked: boolean; onSet: (row: Row, col: Column, v: unknown) => void
  onClose: () => void; onMove: (d: 1 | -1) => void; onDelete: () => void
}) {
  const row = db.rows.find(r => r.id === rowId)!
  const [first, ...props] = db.columns
  const [body, setBody] = useState<{ markdown: string; blocks: unknown[] | null } | null>(null)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    let live = true
    setBody(null)
    api<{ markdown: string; blocks: unknown[] | null }>('GET', `/databases/${db.id}/rows/${rowId}`)
      .then(r => { if (live) setBody({ markdown: r.markdown ?? '', blocks: Array.isArray(r.blocks) ? r.blocks : null }) }, () => { if (live) setBody({ markdown: '', blocks: null }) })
    return () => { live = false }
  }, [db.id, rowId])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable=true]')
      if (e.key === 'Escape' && !typing) onClose()
      if (!typing && (e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); onMove(e.key === 'ArrowDown' ? 1 : -1) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, onMove])
  const title = str(row.values[first?.id ?? ''])
  const page: PageFull | null = body && {
    id: 'row:' + row.id, title, markdown: body.markdown, blocks: body.blocks, children: [], path: []
  } as unknown as PageFull
  const save = (blocks: unknown[], markdown: string) => api('PATCH', `/databases/${db.id}/rows/${row.id}`, { blocks, markdown })
  return createPortal(
    <div className={`xrow-wrap ${wide ? 'wide' : ''}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="xrow" role="dialog" aria-label={title || 'Untitled'}>
        <div className="xrow-top">
          <button title="Close (Esc)" onClick={onClose}>»</button>
          <button title={wide ? 'Side peek' : 'Centre peek'} onClick={() => setWide(w => !w)}>{wide ? '⇥' : '⤢'}</button>
          <span className="grow" />
          <span className="xrow-crumb">{db.title || 'Untitled database'}</span>
          <button title="Previous row (⌘⇧↑)" onClick={() => onMove(-1)}>↑</button>
          <button title="Next row (⌘⇧↓)" onClick={() => onMove(1)}>↓</button>
          {!locked && <button title="Delete row" onClick={() => { if (window.confirm(`Delete “${title || 'this row'}”?`)) onDelete() }}>🗑</button>}
        </div>
        <div className="xrow-scroll">
          <h1 key={row.id} className="xrow-title" contentEditable={!locked} suppressContentEditableWarning
            onBlur={e => { const v = e.currentTarget.textContent?.trim() ?? ''; if (first && v !== title) onSet(row, first, v) }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); document.querySelector<HTMLElement>('.xrow .bn-editor')?.focus() } }}>{title}</h1>
          <div className="xrow-props">
            {props.map(c => (
              <div key={c.id} className="xrow-prop">
                <div className="k"><i>{TYPE_ICON[c.type]}</i>{c.name}</div>
                <div className={`v t-${c.type}`}><Cell col={c} value={row.values[c.id]} locked={locked} onSet={v => onSet(row, c, v)} /></div>
              </div>
            ))}
            <div className="xrow-prop">
              <div className="k"><i>◷</i>Last edited</div>
              <div className="v"><span className="xdb-v">{row['modified-by'] && <Face who={row['modified-by']} size="s" />} {row['modified-by'] ? `${row['modified-by']}, ` : ''}{since(row.modified)}</span></div>
            </div>
          </div>
          <div className="xrow-body">
            {page ? <PageEditor key={row.id} page={page} locked={locked} onSave={save} /> : <div className="muted" style={{ padding: '8px 0' }}>Loading…</div>}
          </div>
        </div>
      </aside>
    </div>,
    document.body)
}
