import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../lib/api'
import { useWS } from '../../lib/context'
import { ago } from '../../lib/dates'
import { PERSONAS } from '../../lib/agents'
import { Face } from '../Face'
import { MenuItem, Popover, usePop } from '../Popover'
import { Cell, type Ctx } from './cells'
import {
  OPS_FOR, VIEW_TYPES, fmtDay, groupable, isComputed, needsValue, newId, relIds, str, titleOf,
  type Column, type DB, type Op, type Related, type Row, type Template, type View, type ViewType
} from './model'

/* ---------- View tabs ---------- */

export function ViewTabs({ views, current, locked, onPick, onViews }: {
  views: View[]; current: View; locked: boolean; onPick: (id: string) => void; onViews: (v: View[], pick?: string) => void
}) {
  const [menu, openMenu, closeMenu] = usePop()
  const [add, openAdd, closeAdd] = usePop()
  const icon = (t: ViewType) => VIEW_TYPES.find(x => x[0] === t)?.[2] ?? '▤'
  return (
    <div className="xdb-tabs" role="tablist">
      {views.map(v => (
        <button key={v.id} role="tab" aria-selected={v.id === current.id} className={`xdb-tab ${v.id === current.id ? 'on' : ''}`}
          onClick={e => { if (v.id === current.id && !locked) openMenu(e.currentTarget); else onPick(v.id) }}>
          <i>{icon(v.type)}</i>{v.name}
        </button>
      ))}
      {!locked && <button className="xdb-tab add" title="Add a view" onClick={e => openAdd(e.currentTarget)}>+</button>}
      {add && (
        <Popover anchor={add} onClose={closeAdd} width={200}>
          <div className="xdb-pophead">Add a view</div>
          {VIEW_TYPES.map(([t, label, ic]) => (
            <MenuItem key={t} onClick={() => { closeAdd(); const id = newId('v'); onViews([...views, { id, name: label, type: t }], id) }}><i className="ti">{ic}</i>{label}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && <ViewMenu anchor={menu} view={current} views={views} onClose={closeMenu} onViews={onViews} />}
    </div>
  )
}

function ViewMenu({ anchor, view, views, onClose, onViews }: { anchor: HTMLElement; view: View; views: View[]; onClose: () => void; onViews: (v: View[], pick?: string) => void }) {
  const [name, setName] = useState(view.name)
  const put = (patch: Partial<View>) => onViews(views.map(v => (v.id === view.id ? { ...v, ...patch } : v)))
  const finish = () => { if (name.trim() && name.trim() !== view.name) put({ name: name.trim() }); onClose() }
  return (
    <Popover anchor={anchor} onClose={finish} width={240}>
      <div className="xdb-colpop">
        <input autoFocus value={name} aria-label="View name" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') finish() }} />
        <div className="ph">Layout</div>
        <div className="xdb-types">
          {VIEW_TYPES.map(([t, label, ic]) => <button key={t} className={view.type === t ? 'on' : ''} onClick={() => put({ type: t, name: VIEW_TYPES.some(x => x[1] === view.name) ? label : view.name })}><i>{ic}</i>{label}</button>)}
        </div>
        <div className="sep" />
        <MenuItem onClick={() => { onClose(); const id = newId('v'); const i = views.findIndex(v => v.id === view.id); onViews([...views.slice(0, i + 1), { ...view, id, name: `${view.name} copy` }, ...views.slice(i + 1)], id) }}><i className="ti">⧉</i>Duplicate view</MenuItem>
        {views.length > 1 && <MenuItem onClick={() => { onClose(); const rest = views.filter(v => v.id !== view.id); onViews(rest, rest[0].id) }}><i className="ti">🗑</i>Delete view</MenuItem>}
      </div>
    </Popover>
  )
}

/* ---------- Filter, sort, group ---------- */

export function Toolbar({ ctx }: { ctx: Ctx }) {
  const { view, db } = ctx
  const [f, openF, closeF] = usePop()
  const [s, openS, closeS] = usePop()
  const [g, openG, closeG] = usePop()
  const nf = view.filter?.length ?? 0, ns = view.sort?.length ?? 0
  const grouping = view.type === 'table' || view.type === 'list'
  const byLabel = view.type === 'board' ? 'Group' : view.type === 'calendar' ? 'Date' : null
  const groupCol = db.columns.find(c => c.id === (grouping ? view.group : view.by))
  return (<>
    <button className={`xdb-tool ${nf ? 'on' : ''}`} onClick={e => openF(e.currentTarget)}>Filter{nf ? ` · ${nf}` : ''}</button>
    <button className={`xdb-tool ${ns ? 'on' : ''}`} onClick={e => openS(e.currentTarget)}>Sort{ns ? ` · ${ns}` : ''}</button>
    {(grouping || byLabel) && <button className={`xdb-tool ${grouping && groupCol ? 'on' : ''}`} onClick={e => openG(e.currentTarget)}>{byLabel ?? 'Group'}{groupCol && grouping ? ` · ${groupCol.name}` : ''}</button>}
    {f && <FilterPop anchor={f} ctx={ctx} onClose={closeF} />}
    {s && <SortPop anchor={s} ctx={ctx} onClose={closeS} />}
    {g && (
      <Popover anchor={g} onClose={closeG} width={230}>
        <div className="xdb-pophead">{view.type === 'calendar' ? 'Show the calendar by' : view.type === 'board' ? 'Group cards by' : 'Group rows by'}</div>
        {grouping && <MenuItem checked={!view.group} onClick={() => { closeG(); ctx.setView({ group: undefined }) }}>None</MenuItem>}
        {db.columns.filter(c => (view.type === 'calendar' ? c.type === 'date' : view.type === 'board' ? groupable(c) && c.type !== 'checkbox' : groupable(c))).map(c => (
          <MenuItem key={c.id} checked={grouping ? view.group === c.id : groupCol?.id === c.id} onClick={() => { closeG(); ctx.setView(grouping ? { group: c.id } : { by: c.id }) }}>{c.name}</MenuItem>
        ))}
      </Popover>
    )}
  </>)
}

function ValueInput({ col, value, onChange }: { col: Column; value: string; onChange: (v: string) => void }) {
  if (col.type === 'status' || col.type === 'select' || col.type === 'person') {
    const opts = col.type === 'person' ? ['You', ...PERSONAS] : (col.options ?? []).map(o => o.name)
    return <select className="xdb-sel" value={value} onChange={e => onChange(e.target.value)}><option value="">Choose…</option>{opts.map(o => <option key={o}>{o}</option>)}</select>
  }
  if (col.type === 'checkbox') return <select className="xdb-sel" value={value || 'true'} onChange={e => onChange(e.target.value)}><option value="true">Checked</option><option value="false">Unchecked</option></select>
  return <input className="xdb-fin" type={col.type === 'date' ? 'date' : col.type === 'number' ? 'number' : 'text'} placeholder="Value" value={value} onChange={e => onChange(e.target.value)} />
}

function FilterPop({ anchor, ctx, onClose }: { anchor: HTMLElement; ctx: Ctx; onClose: () => void }) {
  const { db, view } = ctx
  const rules = view.filter ?? []
  const set = (next: typeof rules, match = view.match) => ctx.setView({ filter: next, match })
  const add = () => { const c = db.columns[0]; set([...rules, { col: c.id, op: OPS_FOR(c.type)[0][0], value: c.type === 'checkbox' ? 'true' : '' }]) }
  return (
    <Popover anchor={anchor} onClose={onClose} width={470}>
      <div className="xdb-rules">
        {!rules.length && <div className="xdb-note">No filters. Show only the rows you want.</div>}
        {rules.map((r, i) => {
          const col = db.columns.find(c => c.id === r.col) ?? db.columns[0]
          const ops = OPS_FOR(col.type)
          return (
            <div key={i} className="xdb-rule">
              <span className="lead">{i === 0 ? 'Where' : i === 1 ? (
                <select className="xdb-sel" value={view.match ?? 'and'} onChange={e => set(rules, e.target.value as 'and' | 'or')}><option value="and">And</option><option value="or">Or</option></select>
              ) : view.match === 'or' ? 'Or' : 'And'}</span>
              <select className="xdb-sel" value={col.id} onChange={e => { const c = db.columns.find(x => x.id === e.target.value)!; set(rules.map((x, j) => (j === i ? { col: c.id, op: OPS_FOR(c.type)[0][0], value: c.type === 'checkbox' ? 'true' : '' } : x))) }}>
                {db.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select className="xdb-sel" value={ops.some(o => o[0] === r.op) ? r.op : ops[0][0]} onChange={e => set(rules.map((x, j) => (j === i ? { ...x, op: e.target.value as Op } : x)))}>
                {ops.map(([o, label]) => <option key={o} value={o}>{label}</option>)}
              </select>
              {needsValue(r.op) ? <ValueInput col={col} value={r.value ?? ''} onChange={v => set(rules.map((x, j) => (j === i ? { ...x, value: v } : x)))} /> : <span className="grow" />}
              <button className="xdb-x" title="Remove filter" onClick={() => set(rules.filter((_, j) => j !== i))}>×</button>
            </div>
          )
        })}
        <div className="xdb-rulefoot">
          <button className="xdb-link" onClick={add}>+ Add a filter</button>
          {rules.length > 0 && <button className="xdb-link muted" onClick={() => set([])}>Clear all</button>}
        </div>
      </div>
    </Popover>
  )
}

function SortPop({ anchor, ctx, onClose }: { anchor: HTMLElement; ctx: Ctx; onClose: () => void }) {
  const { db, view } = ctx
  const sorts = view.sort ?? []
  const set = (next: typeof sorts) => ctx.setView({ sort: next })
  return (
    <Popover anchor={anchor} onClose={onClose} width={360}>
      <div className="xdb-rules">
        {!sorts.length && <div className="xdb-note">Rows are in your own order (drag them). Add a sort to order them by a column.</div>}
        {sorts.map((s, i) => (
          <div key={i} className="xdb-rule">
            <span className="lead">{i === 0 ? 'Sort by' : 'then'}</span>
            <select className="xdb-sel" value={s.col} onChange={e => set(sorts.map((x, j) => (j === i ? { ...x, col: e.target.value } : x)))}>
              {db.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select className="xdb-sel" value={s.dir} onChange={e => set(sorts.map((x, j) => (j === i ? { ...x, dir: e.target.value as 'asc' | 'desc' } : x)))}>
              <option value="asc">Ascending</option><option value="desc">Descending</option>
            </select>
            <span className="grow" />
            <button className="xdb-x" title="Remove sort" onClick={() => set(sorts.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <div className="xdb-rulefoot">
          <button className="xdb-link" onClick={() => set([...sorts, { col: db.columns.find(c => !sorts.some(s => s.col === c.id))?.id ?? db.columns[0].id, dir: 'asc' }])}>+ Add a sort</button>
          {sorts.length > 0 && <button className="xdb-link muted" onClick={() => set([])}>Clear sorts</button>}
        </div>
      </div>
    </Popover>
  )
}

/* ---------- History ---------- */

interface Change {
  id: string; who: string; at: number; kind: 'add' | 'update' | 'delete' | 'page' | 'schema'
  'row-id'?: string; 'row-title'?: string; 'row-deleted'?: boolean; before: unknown; after: unknown
}

function shown(col: Column | undefined, v: unknown, db: DB, related: Related): string {
  if (v === null || v === undefined || v === '') return 'empty'
  if (!col) return str(v)
  if (col.type === 'checkbox') return v === true || v === 'true' ? 'checked' : 'unchecked'
  if (col.type === 'date') return fmtDay(str(v))
  if (col.type === 'relation') {
    const t = col.db === db.id ? db : related[col.db ?? '']
    return relIds(v).map(id => titleOf(t, t?.rows.find(r => r.id === id)) || 'a row').join(', ') || 'empty'
  }
  const s = str(v)
  return s.length > 60 ? s.slice(0, 57) + '…' : s
}

export function History({ db, related, onClose, onUndone }: { db: DB; related: Related; onClose: () => void; onUndone: () => void }) {
  const { toast, refresh } = useWS()
  const [list, setList] = useState<Change[] | null>(null)
  const load = () => api<Change[]>('GET', `/databases/${db.id}/changes?limit=200`).then(setList, () => setList([]))
  useEffect(() => { void load() }, [db.id, db.modified]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const undo = async (c: Change) => {
    try { await api('POST', `/databases/${db.id}/changes/${c.id}/undo`, {}); toast('Undone'); onUndone(); refresh(); void load() }
    catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t undo that') }
  }
  const col = (id: string) => db.columns.find(c => c.id === id)
  const name = (c: Change) => { const t = c['row-title'] || 'Untitled'; return <b title={t}>{t.length > 48 ? t.slice(0, 46) + '…' : t}</b> }
  const what = (c: Change) => {
    switch (c.kind) {
      case 'add': return c['row-id'] ? <>added {name(c)}</> : <>restored the database</>
      case 'delete': return c['row-id'] ? <>deleted {name(c)}</> : <>deleted the database</>
      case 'page': return <>edited the page of {name(c)}</>
      case 'schema': {
        const b = (c.before ?? {}) as { title?: string; columns?: Column[] }, a = (c.after ?? {}) as { title?: string; columns?: Column[] }
        const bc = b.columns ?? [], ac = a.columns ?? []
        const bits: string[] = []
        if ((b.title ?? '') !== (a.title ?? '')) bits.push(`renamed the database “${a.title || 'Untitled'}”`)
        for (const x of ac) { const o = bc.find(y => y.id === x.id); if (!o) bits.push(`added the column ${x.name}`); else if (o.name !== x.name) bits.push(`renamed ${o.name} to ${x.name}`); else if (o.type !== x.type) bits.push(`made ${x.name} a ${x.type} column`) }
        for (const o of bc) if (!ac.some(y => y.id === o.id)) bits.push(`deleted the column ${o.name}`)
        if (!bits.length && bc.map(x => x.id).join() !== ac.map(x => x.id).join()) bits.push('reordered the columns')
        return <>{bits.length ? bits.join(', ') : 'changed the columns'}</>
      }
      default: {
        const b = (c.before ?? {}) as Record<string, unknown>, a = (c.after ?? {}) as Record<string, unknown>
        const keys = Object.keys(a)
        return <>changed {name(c)}: {keys.map((k, i) => (
          <span key={k} className="xdb-hdiff">{i ? '; ' : ''}{col(k)?.name ?? 'a column'}: <s>{shown(col(k), b[k], db, related)}</s> → {shown(col(k), a[k], db, related)}</span>
        ))}</>
      }
    }
  }
  return createPortal(
    <div className="xdb-modal-wrap" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <aside className="xdb-history" role="dialog" aria-label="History">
        <div className="xdb-mhead"><b>History</b><span className="muted">{db.title || 'Untitled database'}</span><span className="grow" /><button title="Close (Esc)" onClick={onClose}>×</button></div>
        <div className="xdb-hlist">
          {list === null && <div className="xdb-note">Loading…</div>}
          {list?.length === 0 && <div className="xdb-note">No changes yet. Every edit — yours and your agents’ — shows up here.</div>}
          {list?.map(c => (
            <div key={c.id} className="xdb-hitem">
              <Face who={c.who} size="s" />
              <div className="xdb-htext"><span><b>{c.who}</b> {what(c)}</span><span className="muted">{ago(new Date(c.at * 1000).toISOString())}</span></div>
              <button className="xdb-hundo" title="Put back what this change replaced" onClick={() => undo(c)}>Undo</button>
            </div>
          ))}
        </div>
      </aside>
    </div>,
    document.body)
}

/* ---------- Templates ---------- */

export function NewButton({ db, locked, onNew, onTemplates }: { db: DB; locked: boolean; onNew: (template?: Template) => void; onTemplates: (t: Template[]) => Promise<void> }) {
  const [menu, open, close] = usePop()
  const [editing, setEditing] = useState<Template | null>(null)
  if (locked) return null
  const list = db.templates ?? []
  return (<>
    <span className="xdb-newsplit">
      <button className="xdb-new" onClick={() => onNew()}>New</button>
      <button className="xdb-new caret" title="New from a template" aria-label="Templates" onClick={e => open(e.currentTarget)}>▾</button>
    </span>
    {menu && (
      <Popover anchor={menu} onClose={close} width={260}>
        <div className="xdb-pophead">Templates for {db.title || 'this database'}</div>
        {list.map(t => (
          <div key={t.id} className="xdb-tplrow">
            <MenuItem onClick={() => { close(); onNew(t) }}><i className="ti">▤</i>{t.name}</MenuItem>
            <button title="Edit template" onClick={() => { close(); setEditing(t) }}>✎</button>
            <button title="Delete template" onClick={() => onTemplates(list.filter(x => x.id !== t.id))}>×</button>
          </div>
        ))}
        <MenuItem onClick={() => { close(); onNew() }}><i className="ti">▢</i>Empty</MenuItem>
        <div className="sep" />
        <MenuItem onClick={() => { close(); setEditing({ id: newId('t'), name: '', values: {}, markdown: '' }) }}><i className="ti">+</i>New template</MenuItem>
      </Popover>
    )}
    {editing && <TemplateEditor db={db} template={editing} onClose={() => setEditing(null)}
      onSave={async t => { await onTemplates(list.some(x => x.id === t.id) ? list.map(x => (x.id === t.id ? t : x)) : [...list, t]); setEditing(null) }} />}
  </>)
}

export function TemplateEditor({ db, template, onSave, onClose }: { db: DB; template: Template; onSave: (t: Template) => void; onClose: () => void }) {
  const [t, setT] = useState(template)
  const fake: Row = { id: 'template', values: t.values, position: 0, modified: 0 }
  const ctx = { db, computed: {}, related: {}, locked: false }
  return createPortal(
    <div className="xdb-modal-wrap" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="xdb-tpl" role="dialog" aria-label="Template">
        <div className="xdb-mhead"><b>{template.name ? 'Edit template' : 'New template'}</b><span className="muted">{db.title || 'Untitled database'}</span><span className="grow" /><button onClick={onClose} title="Close">×</button></div>
        <div className="xdb-tplbody">
          <input className="xdb-tplname" autoFocus placeholder="Template name (e.g. Application)" value={t.name} onChange={e => setT({ ...t, name: e.target.value })} />
          <div className="xrow-props">
            {db.columns.filter(c => !isComputed(c)).map(c => (
              <div key={c.id} className="xrow-prop">
                <div className="k">{c.name}</div>
                <div className={`v t-${c.type}`}><Cell col={c} row={fake} value={t.values[c.id]} ctx={ctx} onSet={v => setT(x => ({ ...x, values: { ...x.values, [c.id]: v === '' ? undefined : v } }))} /></div>
              </div>
            ))}
          </div>
          <div className="ph">Page</div>
          <textarea className="xdb-tplmd" rows={9} placeholder={'What every new row’s page starts with, in Markdown:\n\n## Steps\n- [ ] Research the company\n- [ ] Tailor the CV'} value={t.markdown} onChange={e => setT({ ...t, markdown: e.target.value })} />
        </div>
        <div className="xdb-mfoot"><button className="xdb-link" onClick={onClose}>Cancel</button><button className="xdb-new" onClick={() => onSave({ ...t, name: t.name.trim() || 'Untitled template' })}>Save template</button></div>
      </div>
    </div>,
    document.body)
}
