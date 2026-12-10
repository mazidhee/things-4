import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, APIError } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { PERSONAS } from '../lib/agents'
import { Face } from './Face'
import { MenuItem, Popover, usePop } from './Popover'
import { PageEditor } from '../pages/Page'
import type { PageFull } from '../lib/types'
import { Cell, type Ctx } from './db/cells'
import { between } from './db/dnd'
import { History, NewButton, Toolbar, ViewTabs } from './db/controls'
import { BoardView, CalendarView, GalleryView, ListView, TableView } from './db/views'
import {
  TYPE_ICON, computeAll, isComputed, str, viewRows, viewsOf,
  type Column, type DB, type Related, type Row, type Template, type View
} from './db/model'
import '../styles/db.css'

export type { DB } from './db/model'

// Databases on a page, as in Notion: your own columns that you and your agents fill in, seen as a
// table, board, calendar, list or gallery (each view with its own filter, sort and group). Agents
// write through the API (Career adds an application, marks a document Done); each row shows who
// touched it last, every change is in History with an Undo, and a file dropped on a database goes to
// the page's agent to fill it in.

const since = (s: number) => ago(new Date(s * 1000).toISOString())

/* ---------- Opening a row from elsewhere (search): things:open-row {db, row} ---------- */

let pendingOpen: { db: string; row: string; at: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('things:open-row', e => {
    const d = (e as CustomEvent<{ db: string; row: string }>).detail
    if (!d?.db || !d?.row) return
    pendingOpen = { db: d.db, row: d.row, at: Date.now() }
    window.dispatchEvent(new Event('things:open-row-pending'))
  })
}

/** Whose page this is: the nearest parent named after an agent (Career › Bank of America → Career). */
function useOwner(pageId: string) {
  const { state } = useWS()
  return useMemo(() => {
    let p = state.pages.find(x => x.id === pageId)
    const top = p
    let owner = top?.section === 'work' ? 'Work' : PERSONAS[0]
    for (let i = 0; p && i < 20; i++) {
      const hit = PERSONAS.find(n => n.toLowerCase() === (p!.title ?? '').toLowerCase())
      if (hit) { owner = hit; break }
      p = state.pages.find(x => x.id === p!.parent)
    }
    return { owner, pageTitle: top?.title || 'Untitled' }
  }, [state.pages, pageId])
}

/** One database, refetched whenever the workspace changes. `gone` once it's deleted. */
function useDatabase(id: string) {
  const { state } = useWS()
  const [db, setDb] = useState<DB | null>(null)
  const [gone, setGone] = useState(false)
  const reload = useCallback(async () => {
    try { const d = await api<DB>('GET', `/databases/${id}`); setDb(d); setGone(false) }
    catch (e) { if (e instanceof APIError && e.status === 404) setGone(true) }
  }, [id])
  useEffect(() => { void reload() }, [reload, state])
  return { db, setDb, reload, gone }
}

/** The databases a database's relations point to. */
function useRelated(db: DB | null) {
  const { state } = useWS()
  const [related, setRelated] = useState<Related>({})
  const targets = useMemo(() => [...new Set((db?.columns ?? []).filter(c => c.type === 'relation' && c.db && c.db !== db?.id).map(c => c.db!))].sort().join(','), [db])
  useEffect(() => {
    if (!targets) { setRelated({}); return }
    let live = true
    Promise.all(targets.split(',').map(id => api<DB>('GET', `/databases/${id}`).then(d => [id, d] as const, () => [id, undefined] as const)))
      .then(list => { if (live) setRelated(Object.fromEntries(list)) })
    return () => { live = false }
  }, [targets, state])
  return related
}

/** Every database on this page that isn't placed in the page body as a block, under the body. */
export function PageDatabases({ pageId, locked, skip }: { pageId: string; locked: boolean; skip?: string[] | null }) {
  const { state } = useWS()
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    let live = true
    api<{ id: string }[]>('GET', `/databases?page=${encodeURIComponent(pageId)}`).then(list => { if (live) setIds(list.map(d => d.id)) }, () => {})
    return () => { live = false }
  }, [pageId, state])
  // Until the editor says which databases it shows as blocks, show none (so nothing renders twice).
  if (skip === null) return null
  const shown = ids.filter(id => !skip?.includes(id))
  if (!shown.length) return null
  return <div className="xdbs">{shown.map(id => <DatabaseById key={id} id={id} locked={locked} />)}</div>
}

function DatabaseById({ id, locked }: { id: string; locked: boolean }) {
  const { db, setDb, reload } = useDatabase(id)
  if (!db) return null
  return <DatabaseOwned db={db} locked={locked} onChange={setDb} reload={reload} />
}

/** A database placed in a page's body (the editor's "database" block). */
export function DatabaseBlock({ dbId, locked, onRemove }: { dbId: string; locked: boolean; onRemove?: () => void }) {
  const { db, setDb, reload, gone } = useDatabase(dbId)
  if (gone) return (
    <div className="xdb-gone" contentEditable={false}>
      <span>▦ This database was deleted.</span>
      {onRemove && !locked && <button onClick={onRemove}>Remove</button>}
    </div>
  )
  if (!db) return <div className="xdb-loading" contentEditable={false}>Loading database…</div>
  return <div className="xdb-block" contentEditable={false}><DatabaseOwned db={db} locked={locked} onChange={setDb} reload={reload} /></div>
}

function DatabaseOwned(p: { db: DB; locked: boolean; onChange: (db: DB) => void; reload: () => Promise<void> }) {
  const { owner, pageTitle } = useOwner(p.db['page-id'])
  return <Database {...p} owner={owner} pageTitle={pageTitle} />
}

const viewKey = (id: string) => `xdb-view:${id}`
const readView = (id: string) => { try { return localStorage.getItem(viewKey(id)) } catch { return null } }
const writeView = (id: string, v: string) => { try { localStorage.setItem(viewKey(id), v) } catch { /* private mode */ } }

function Database({ db, locked, owner, pageTitle, onChange, reload }: { db: DB; locked: boolean; owner: string; pageTitle: string; onChange: (db: DB) => void; reload: () => Promise<void> }) {
  const { refresh, toast } = useWS()
  const [menu, openMenu, closeMenu] = usePop()
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [history, setHistory] = useState(false)
  const [dropping, setDropping] = useState(false)
  const views = viewsOf(db)
  const [viewId, setViewId] = useState<string>(() => readView(db.id) ?? views[0].id)
  const view = views.find(v => v.id === viewId) ?? views[0]
  const related = useRelated(db)
  const computed = useMemo(() => computeAll(db, related), [db, related])
  const rows = useMemo(() => viewRows(db, view, computed), [db, view, computed])
  const dbRef = useRef(db); dbRef.current = db

  const call = async <T,>(method: string, path: string, body?: unknown) => {
    try { return await api<T>(method, `/databases/${db.id}${path}`, body) } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save that'); return null }
  }
  const pick = (id: string) => { setViewId(id); writeView(db.id, id) }
  const saveViews = async (next: View[], select?: string) => {
    onChange({ ...dbRef.current, views: next })
    if (select) pick(select)
    await call('PATCH', '', { views: next })
  }
  const setView = (patch: Partial<View>) => saveViews(views.map(v => (v.id === view.id ? { ...v, ...patch } : v)))
  const setCell = async (row: Row, col: Column, value: unknown) => {
    const cur = dbRef.current
    onChange({ ...cur, rows: cur.rows.map(r => (r.id === row.id ? { ...r, values: { ...r.values, [col.id]: value }, modified: Date.now() / 1000, 'modified-by': undefined } : r)) })
    await call('PATCH', `/rows/${row.id}`, { values: { [col.id]: value === '' ? null : value } }); refresh()
  }
  /** A new row; in a filtered view it starts with the values the filters ask for, as in Notion. */
  const addRow = async (values: Record<string, unknown> = {}, open = false, template?: Template) => {
    const pre: Record<string, unknown> = {}
    for (const r of view.filter ?? []) {
      const c = db.columns.find(x => x.id === r.col)
      if (!c || r.op !== 'is' || !r.value || isComputed(c) || c.type === 'relation') continue
      pre[c.id] = c.type === 'checkbox' ? r.value === 'true' : c.type === 'number' ? Number(r.value) : r.value
    }
    const made = await call<{ rows: Row[] }>('POST', '/rows', { values: { ...pre, ...values }, ...(template ? { template: template.id } : {}) })
    await reload(); refresh()
    const id = made?.rows?.[0]?.id
    if (open && id) setOpenRow(id)
  }
  const deleteRow = async (row: Row) => {
    const name = str(row.values[db.columns[0]?.id ?? '']) || 'Untitled'
    if (openRow === row.id) setOpenRow(null)
    onChange({ ...dbRef.current, rows: dbRef.current.rows.filter(r => r.id !== row.id) })
    const r = await call<{ change?: string }>('DELETE', `/rows/${row.id}`)
    await reload(); refresh()
    if (r?.change) toast(`Deleted “${name}”`, { label: 'Undo', run: async () => { await api('POST', `/databases/${db.id}/changes/${r.change}/undo`, {}); await reload(); refresh() } })
  }
  const placeRow = async (row: Row, list: Row[], index: number, values?: Record<string, unknown>) => {
    const prev = list[index - 1]?.position, next = list[index]?.position
    const cur = dbRef.current
    if (prev !== undefined && next !== undefined && prev >= next) {
      // Positions collide (old rows): number the whole database again around the move.
      const order = cur.rows.filter(r => r.id !== row.id)
      const at = list[index] ? order.findIndex(r => r.id === list[index].id) : order.length
      order.splice(at < 0 ? order.length : at, 0, row)
      onChange({ ...cur, rows: order.map((r, i) => ({ ...r, position: i + 1, values: r.id === row.id && values ? { ...r.values, ...values } : r.values })) })
      await Promise.all(order.map((r, i) => (r.position !== i + 1 || r.id === row.id) && call('PATCH', `/rows/${r.id}`, { position: i + 1, ...(r.id === row.id && values ? { values } : {}) })))
    } else {
      const position = between(prev, next)
      const moved = { ...row, position, values: values ? { ...row.values, ...values } : row.values }
      onChange({ ...cur, rows: cur.rows.map(r => (r.id === row.id ? moved : r)).sort((a, b) => a.position - b.position) })
      await call('PATCH', `/rows/${row.id}`, { position, ...(values ? { values } : {}) })
    }
    refresh()
  }
  const setColumns = async (columns: Column[]) => { onChange({ ...dbRef.current, columns }); await call('PATCH', '', { columns }); await reload() }
  const setTemplates = async (templates: Template[]) => { onChange({ ...dbRef.current, templates }); await call('PATCH', '', { templates }); await reload() }
  const deleteDb = async () => {
    closeMenu()
    if (!window.confirm(`Delete “${db.title || 'this database'}” and its ${db.rows.length} rows?`)) return
    const r = await call<{ change?: string }>('DELETE', '')
    refresh()
    if (r?.change) toast(`Deleted “${db.title || 'Untitled database'}”`, { label: 'Undo', run: async () => { await api('POST', `/databases/${db.id}/changes/${r.change}/undo`, {}); refresh() } })
  }

  /** Files dropped on the database go to the page's agent, attached, with what to do with them. */
  const fill = (files: File[]) => {
    if (!files.length) return
    const names = files.map(f => f.name).join(', ')
    const text = `Fill the “${db.title || 'Untitled'}” database on my Things 4 page “${pageTitle}” (database id ${db.id}) from the attached file${files.length > 1 ? 's' : ''} (${names}). Read it first with MAC_DATABASE_READ to see its columns and rows, then with MAC_DATABASE_WRITE add a row for each item in the file, or update the row that's already there. Fill only what the file says, leave the rest empty, and put longer details on the row's own page. Then tell me in one line what you added.`
    window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: owner, text, files, send: true } }))
    toast(`Sent ${files.length > 1 ? `${files.length} files` : `“${files[0].name}”`} to ${owner} to fill in “${db.title || 'Untitled'}”`)
  }
  const pickFiles = () => {
    closeMenu()
    const input = document.createElement('input')
    input.type = 'file'; input.multiple = true
    input.onchange = () => fill(Array.from(input.files ?? []))
    input.click()
  }
  const hasFiles = (e: React.DragEvent) => !locked && Array.from(e.dataTransfer?.types ?? []).includes('Files')

  // Opened from search (things:open-row): show the row, switching to a view that has it if needed.
  useEffect(() => {
    const take = () => {
      const p = pendingOpen
      if (!p || p.db !== db.id || Date.now() - p.at > 20000) return
      if (!db.rows.some(r => r.id === p.row)) return
      pendingOpen = null
      if (!rows.some(r => r.id === p.row)) {
        const fits = views.find(v => viewRows(db, v, computed).some(r => r.id === p.row))
        if (fits) pick(fits.id)
      }
      setOpenRow(p.row)
      requestAnimationFrame(() => document.querySelector(`[data-db="${db.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
    }
    take()
    window.addEventListener('things:open-row-pending', take)
    return () => window.removeEventListener('things:open-row-pending', take)
  }, [db, rows, computed]) // eslint-disable-line react-hooks/exhaustive-deps

  const ctx: Ctx = { db, view, rows, computed, related, locked, setCell, addRow: (v, o) => void addRow(v, o), openRow: setOpenRow, deleteRow, placeRow, setColumns, setView }
  const status = db.columns.find(c => c.type === 'status')
  const count = status ? db.rows.filter(r => /done|complete/i.test(str(r.values[status.id]))).length : null
  const Body = { table: TableView, board: BoardView, calendar: CalendarView, list: ListView, gallery: GalleryView }[view.type] ?? TableView

  return (
    <div className={`xdb ${dropping ? 'dropping' : ''}`} data-db={db.id}
      onDragOverCapture={e => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDropping(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
      onDropCapture={e => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); setDropping(false); fill(Array.from(e.dataTransfer.files)) } }}>
      <div className="xdb-head">
        <input className="xdb-title" defaultValue={db.title} key={db.title} placeholder="Untitled database" disabled={locked}
          onBlur={e => { if (e.target.value !== db.title) call('PATCH', '', { title: e.target.value }).then(reload) }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        <span className="xdb-meta">
          {count !== null && db.rows.length > 0 && <>{count} of {db.rows.length} done · </>}
          {db['modified-by'] && <Face who={db['modified-by']} size="s" />}
          {db['modified-by'] ? `${db['modified-by']} updated ${since(db.modified)}` : `Updated ${since(db.modified)}`}
        </span>
      </div>
      <div className="xdb-bar">
        <ViewTabs views={views} current={view} locked={locked} onPick={pick} onViews={saveViews} />
        <span className="grow" />
        <Toolbar ctx={ctx} />
        <button className="xdb-more" title="Database options" aria-label="Database options" onClick={e => openMenu(e.currentTarget)}>⋯</button>
        <NewButton db={db} locked={locked} onNew={t => void addRow({}, true, t)} onTemplates={setTemplates} />
      </div>
      <Body ctx={ctx} />
      {dropping && <div className="xdb-drop"><div><Face who={owner} size="s" /> Drop to have {owner} fill in “{db.title || 'Untitled'}” from this file</div></div>}
      {openRow && db.rows.some(r => r.id === openRow) && (
        <RowPeek ctx={ctx} rowId={openRow} onClose={() => setOpenRow(null)} onTemplates={setTemplates}
          onMove={d => { const list = rows.some(r => r.id === openRow) ? rows : db.rows; const i = list.findIndex(r => r.id === openRow); const n = list[i + d]; if (n) setOpenRow(n.id) }} />
      )}
      {history && <History db={db} related={related} onClose={() => setHistory(false)} onUndone={() => void reload()} />}
      {menu && (
        <Popover anchor={menu} onClose={closeMenu} width={250}>
          <MenuItem onClick={() => { closeMenu(); window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: owner, text: `Keep the “${db.title || 'Untitled'}” database on my Things 4 page “${pageTitle}” up to date (read it with MAC_DATABASE_READ, change it with MAC_DATABASE_WRITE): ` } })) }}><Face who={owner} size="s" />Ask {owner} to keep it up to date</MenuItem>
          {!locked && <MenuItem onClick={pickFiles}><i className="ti">⇪</i>Fill in from a file…</MenuItem>}
          <MenuItem onClick={() => { closeMenu(); setHistory(true) }}><i className="ti">◷</i>History</MenuItem>
          {!locked && <><div className="sep" /><MenuItem onClick={deleteDb}><i className="ti">🗑</i>Delete database</MenuItem></>}
        </Popover>
      )}
    </div>
  )
}

/** A row opened as a page, in a side panel as in Notion: its title (first column), the other
 *  columns as properties, and its own page body that you or an agent can write in. */
function RowPeek({ ctx, rowId, onClose, onMove, onTemplates }: {
  ctx: Ctx; rowId: string; onClose: () => void; onMove: (d: 1 | -1) => void; onTemplates: (t: Template[]) => Promise<void>
}) {
  const { db, locked } = ctx
  const { toast } = useWS()
  const row = db.rows.find(r => r.id === rowId)!
  const [first, ...props] = db.columns
  const [body, setBody] = useState<{ markdown: string; blocks: unknown[] | null } | null>(null)
  const [wide, setWide] = useState(false)
  const latest = useRef('')
  useEffect(() => {
    let live = true
    setBody(null)
    api<{ markdown: string; blocks: unknown[] | null }>('GET', `/databases/${db.id}/rows/${rowId}`)
      .then(r => { if (live) { latest.current = r.markdown ?? ''; setBody({ markdown: r.markdown ?? '', blocks: Array.isArray(r.blocks) ? r.blocks : null }) } }, () => { if (live) setBody({ markdown: '', blocks: null }) })
    return () => { live = false }
  }, [db.id, rowId])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable=true]')
      if (e.key === 'Escape' && !typing && !document.querySelector('.pop, .xdb-modal-wrap')) onClose()
      if (!typing && (e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); onMove(e.key === 'ArrowDown' ? 1 : -1) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, onMove])
  const title = str(row.values[first?.id ?? ''])
  const page: PageFull | null = body && {
    id: 'row:' + row.id, title, markdown: body.markdown, blocks: body.blocks, children: [], path: []
  } as unknown as PageFull
  const save = (blocks: unknown[], markdown: string) => { latest.current = markdown; return api('PATCH', `/databases/${db.id}/rows/${row.id}`, { blocks, markdown }) }
  const asTemplate = async () => {
    const values = Object.fromEntries(Object.entries(row.values).filter(([k, v]) => k !== first?.id && v !== null && v !== '' && !isComputed(db.columns.find(c => c.id === k) ?? { type: 'text' } as Column)))
    const name = window.prompt('Name the template', title || 'Template')
    if (name === null) return
    await onTemplates([...(db.templates ?? []), { id: 't' + Math.random().toString(36).slice(2, 10), name: name.trim() || 'Untitled template', values, markdown: latest.current }])
    toast(`Saved “${name.trim() || 'Untitled template'}” as a template. Pick it from New ▾.`)
  }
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
          {!locked && <button title="Save as a template" onClick={asTemplate}>⧉</button>}
          {!locked && <button title="Delete row" onClick={() => ctx.deleteRow(row)}>🗑</button>}
        </div>
        <div className="xrow-scroll">
          <h1 key={row.id} className="xrow-title" contentEditable={!locked} suppressContentEditableWarning
            onBlur={e => { const v = e.currentTarget.textContent?.trim() ?? ''; if (first && v !== title) ctx.setCell(row, first, v) }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); document.querySelector<HTMLElement>('.xrow .bn-editor')?.focus() } }}>{title}</h1>
          <div className="xrow-props">
            {props.map(c => (
              <div key={c.id} className="xrow-prop">
                <div className="k"><i>{TYPE_ICON[c.type]}</i>{c.name}</div>
                <div className={`v t-${c.type}`}><Cell col={c} row={row} value={row.values[c.id]} ctx={ctx} onSet={v => ctx.setCell(row, c, v)} /></div>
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
