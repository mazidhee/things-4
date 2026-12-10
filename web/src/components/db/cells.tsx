import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { useWS } from '../../lib/context'
import { PERSONAS } from '../../lib/agents'
import { Face } from '../Face'
import { MenuItem, Popover, usePop } from '../Popover'
import {
  COLORS, ROLLUPS, TYPES, fmtDay, fvText, isErr, newId, relIds, str, titleOf, groupable,
  type Column, type Computed, type DB, type FV, type Option, type Related, type Row, type View, type ColType, type RollupFn
} from './model'

/** What every view gets from the database it shows. */
export interface Ctx {
  db: DB; view: View; rows: Row[]; computed: Computed; related: Related; locked: boolean
  setCell: (row: Row, col: Column, v: unknown) => void
  addRow: (values?: Record<string, unknown>, open?: boolean) => void
  openRow: (id: string) => void
  deleteRow: (row: Row) => void
  /** Puts a row at `index` in `list` (the rows around where it was dropped), optionally changing values. */
  placeRow: (row: Row, list: Row[], index: number, values?: Record<string, unknown>) => void
  setColumns: (cols: Column[]) => void
  setView: (patch: Partial<View>) => void
}

const personOptions = (): Option[] => ['You', ...PERSONAS].map(p => ({ name: p, color: 'gray' }))

/** A computed value (formula, rollup) as text, a tick, or a bar for "% done". */
export function Computed({ col, v }: { col: Column; v: FV }) {
  if (isErr(v)) return <span className="xdb-v ro err" title={v.error}>⚠ {v.error}</span>
  if (typeof v === 'boolean') return <span className="xdb-v ro"><span className={`xdb-tick ${v ? 'on' : ''}`}>{v ? '✓' : ''}</span></span>
  if (col.type === 'rollup' && col.fn === 'percent_done' && typeof v === 'number') {
    return <span className="xdb-v ro"><span className="xdb-pct"><i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></span>{v}%</span>
  }
  if (Array.isArray(v)) return <span className="xdb-v ro chips">{v.map((x, i) => <span key={i} className="xdb-chip">{fvText(x)}</span>)}</span>
  return <span className={`xdb-v ro ${typeof v === 'number' ? 'num' : ''}`}>{fvText(v)}</span>
}

/** One cell you can edit: pills for status/select/person, chips for relations, text for the rest. */
export function Cell({ col, row, value, ctx, onSet }: { col: Column; row: Row; value: unknown; ctx: Pick<Ctx, 'db' | 'computed' | 'related' | 'locked'>; onSet: (v: unknown) => void }) {
  const { locked } = ctx
  const [anchor, open, close] = usePop()
  const v = str(value)
  const [editing, setEditing] = useState(false)
  if (col.type === 'rollup' || col.type === 'formula') return <Computed col={col} v={ctx.computed[row.id]?.[col.id] ?? null} />
  if (col.type === 'relation') return <RelationCell col={col} ids={relIds(value)} ctx={ctx} onSet={onSet} />
  if (col.type === 'checkbox') return <input type="checkbox" className="xdb-check" disabled={locked} checked={value === true || v === 'true'} onChange={e => onSet(e.target.checked)} />
  if (col.type === 'status' || col.type === 'select' || col.type === 'person') {
    const options: Option[] = col.type === 'person' ? personOptions() : col.options ?? []
    return (<>
      <button className="xdb-pick" disabled={locked} onClick={e => open(e.currentTarget)}>
        {v ? <Pill col={col} name={v} /> : <span className="ph">Empty</span>}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={close} width={220}>
          {options.map(x => <MenuItem key={x.name} checked={x.name === v} onClick={() => { close(); onSet(x.name) }}><Pill col={col} name={x.name} /></MenuItem>)}
          {v && <MenuItem onClick={() => { close(); onSet('') }}>Clear</MenuItem>}
        </Popover>
      )}
    </>)
  }
  // Text, numbers, dates and links read as plain text; a click turns the cell into an input (as in Notion).
  const shown = col.type === 'date' && v ? fmtDay(v) : v
  if (!editing) return (
    <span className={`xdb-v ${locked ? '' : 'edit'} ${col.type === 'number' ? 'num' : ''}`} onClick={() => { if (!locked) setEditing(true) }}>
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

export function Pill({ col, name }: { col: Column; name: string }) {
  if (col.type === 'person') return <span className="xdb-person"><Face who={name} size="s" />{name}</span>
  const o = col.options?.find(x => x.name.toLowerCase() === name.toLowerCase())
  return <span className={`xdb-pill c-${o?.color ?? 'gray'} ${col.type === 'status' ? 'st' : ''}`}>{name}</span>
}

/** A value shown, not edited (cards, list rows, calendar). Nothing for an empty value. */
export function PropView({ col, row, ctx }: { col: Column; row: Row; ctx: Pick<Ctx, 'db' | 'computed' | 'related'> }) {
  const raw = row.values[col.id]
  if (col.type === 'rollup' || col.type === 'formula') {
    const v = ctx.computed[row.id]?.[col.id] ?? null
    if (v === null || v === '' || (Array.isArray(v) && !v.length) || v === false) return null
    return <span className="xdb-pv"><Computed col={col} v={v} /></span>
  }
  if (col.type === 'relation') {
    const target = col.db === ctx.db.id ? ctx.db : ctx.related[col.db ?? '']
    const ids = relIds(raw)
    if (!ids.length) return null
    return <span className="xdb-pv chips">{ids.map(id => <span key={id} className="xdb-chip">↗ {titleOf(target, target?.rows.find(r => r.id === id)) || 'Untitled'}</span>)}</span>
  }
  const v = str(raw)
  if (col.type === 'checkbox') return raw === true || v === 'true' ? <span className="xdb-pv"><span className="xdb-tick on">✓</span>{col.name}</span> : null
  if (!v) return null
  if (col.type === 'status' || col.type === 'select' || col.type === 'person') return <span className="xdb-pv"><Pill col={col} name={v} /></span>
  if (col.type === 'date') return <span className="xdb-pv muted">{fmtDay(v)}</span>
  if (col.type === 'url') return <span className="xdb-pv muted">{v.replace(/^https?:\/\/(www\.)?/, '')}</span>
  return <span className="xdb-pv muted">{v}</span>
}

/** Links to rows of another database, as chips; a searchable popover picks them. */
function RelationCell({ col, ids, ctx, onSet }: { col: Column; ids: string[]; ctx: Pick<Ctx, 'db' | 'related' | 'locked'>; onSet: (v: unknown) => void }) {
  const [anchor, open, close] = usePop()
  const target = col.db === ctx.db.id ? ctx.db : ctx.related[col.db ?? '']
  return (<>
    <button className="xdb-pick rel" disabled={ctx.locked} onClick={e => open(e.currentTarget)}>
      {ids.length ? <span className="xdb-chips">{ids.map(id => <span key={id} className="xdb-chip">↗ {titleOf(target, target?.rows.find(r => r.id === id)) || 'Untitled'}</span>)}</span> : <span className="ph">Empty</span>}
    </button>
    {anchor && <RelationPicker anchor={anchor} target={target} picked={ids} onClose={close} onChange={next => onSet(next.length ? next : null)} />}
  </>)
}

export function RelationPicker({ anchor, target, picked, onChange, onClose }: { anchor: HTMLElement; target?: DB; picked: string[]; onChange: (ids: string[]) => void; onClose: () => void }) {
  const { refresh, toast } = useWS()
  const [q, setQ] = useState('')
  const [ids, setIds] = useState(picked)
  const first = target?.columns[0]
  const list = useMemo(() => (target?.rows ?? [])
    .filter(r => titleOf(target, r).toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id))), [target, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => { const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]; setIds(next); onChange(next) }
  const make = async () => {
    if (!target || !first) return
    try {
      const r = await api<{ rows: Row[] }>('POST', `/databases/${target.id}/rows`, { values: { [first.id]: q.trim() } })
      const id = r.rows?.[0]?.id
      if (id) { const next = [...ids, id]; setIds(next); onChange(next); setQ(''); refresh() }
    } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t add that') }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={300}>
      {!target ? <div className="xdb-note">Choose which database this column links to in its menu (click the column’s name).</div> : (<>
        <input className="xdb-search" autoFocus placeholder={`Link a row from ${target.title || 'Untitled'}…`} value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { if (list[0] && q.trim()) toggle(list[0].id); else if (q.trim()) void make() } }} />
        <div className="xdb-plist">
          {list.map(r => <MenuItem key={r.id} checked={ids.includes(r.id)} onClick={() => toggle(r.id)}><span className="xdb-rel-ic">▤</span>{titleOf(target, r) || 'Untitled'}</MenuItem>)}
          {!list.length && !q.trim() && <div className="xdb-note">No rows in {target.title || 'that database'} yet.</div>}
          {q.trim() && !list.some(r => titleOf(target, r).toLowerCase() === q.trim().toLowerCase()) && <MenuItem onClick={make}>+ New “{q.trim()}” in {target.title || 'Untitled'}</MenuItem>}
        </div>
      </>)}
    </Popover>
  )
}

/** A column's name, type and settings, plus sort / filter / group shortcuts for the current view. */
export function ColumnMenu({ anchor, col, ctx, onClose }: { anchor: HTMLElement; col: Column; ctx: Ctx; onClose: () => void }) {
  const { db, view } = ctx
  const cols = db.columns
  const [name, setName] = useState(col.name)
  const [opt, setOpt] = useState('')
  const [expr, setExpr] = useState(col.expr ?? '')
  const [dbs, setDbs] = useState<{ id: string; title: string }[] | null>(null)
  const put = (next: Column) => ctx.setColumns(cols.map(c => (c.id === col.id ? next : c)))
  useEffect(() => { if (col.type === 'relation' && !dbs) api<{ id: string; title: string }[]>('GET', '/databases').then(setDbs, () => setDbs([])) }, [col.type]) // eslint-disable-line react-hooks/exhaustive-deps
  const setType = (t: ColType) => put({
    ...col, type: t,
    options: t === 'status' || t === 'select' ? col.options ?? (t === 'status' ? [{ name: 'Not started', color: 'gray' }, { name: 'In progress', color: 'blue' }, { name: 'Done', color: 'green' }] : []) : col.options,
    fn: t === 'rollup' ? col.fn ?? 'count' : col.fn,
    db: t === 'relation' ? col.db ?? db.id : col.db
  })
  const rels = cols.filter(c => c.type === 'relation')
  const relCol = rels.find(c => c.id === col.relation)
  const relDb = relCol ? (relCol.db === db.id ? db : ctx.related[relCol.db ?? '']) : undefined
  const preview = col.type === 'formula' && db.rows[0] ? ctx.computed[db.rows[0].id]?.[col.id] : undefined
  const finish = () => {
    let next = col
    if (name.trim() && name !== col.name) next = { ...next, name: name.trim() }
    if (col.type === 'formula' && expr !== (col.expr ?? '')) next = { ...next, expr }
    if (next !== col) put(next)
    onClose()
  }
  return (
    <Popover anchor={anchor} onClose={finish} width={270}>
      <div className="xdb-colpop">
        <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') finish() }} />
        {!ctx.locked && (<>
          <div className="ph">Type</div>
          <div className="xdb-types">
            {TYPES.map(([t, label, ic]) => (
              <button key={t} className={col.type === t ? 'on' : ''} onClick={() => setType(t)}><i>{ic}</i>{label}</button>
            ))}
          </div>
        </>)}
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
        {col.type === 'relation' && (<>
          <div className="ph">Links to</div>
          <select className="xdb-sel wide" value={col.db ?? ''} onChange={e => put({ ...col, db: e.target.value })}>
            <option value={db.id}>This database ({db.title || 'Untitled'})</option>
            {(dbs ?? []).filter(d => d.id !== db.id).map(d => <option key={d.id} value={d.id}>{d.title || 'Untitled'}</option>)}
          </select>
          {!ctx.locked && <TwoWay col={col} ctx={ctx} put={put} />}
        </>)}
        {col.type === 'rollup' && (<>
          <div className="ph">Relation</div>
          {rels.length ? (
            <select className="xdb-sel wide" value={col.relation ?? ''} onChange={e => put({ ...col, relation: e.target.value, target: undefined })}>
              <option value="">Choose…</option>
              {rels.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          ) : <div className="xdb-note">Add a Relation column first.</div>}
          {relDb && (<>
            <div className="ph">Property</div>
            <select className="xdb-sel wide" value={col.target ?? ''} onChange={e => put({ ...col, target: e.target.value })}>
              <option value="">(rows)</option>
              {relDb.columns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </>)}
          <div className="ph">Calculate</div>
          <select className="xdb-sel wide" value={col.fn ?? 'count'} onChange={e => put({ ...col, fn: e.target.value as RollupFn })}>
            {ROLLUPS.map(([f, label]) => <option key={f} value={f}>{label}</option>)}
          </select>
        </>)}
        {col.type === 'formula' && (<>
          <div className="ph">Formula</div>
          <textarea className="xdb-expr" rows={3} spellCheck={false} value={expr} placeholder={'if(prop("Status") == "Done", "✓", "")'}
            onChange={e => setExpr(e.target.value)} onBlur={() => { if (expr !== (col.expr ?? '')) put({ ...col, expr }) }}
            onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) put({ ...col, expr }) }} />
          {preview !== undefined && expr === (col.expr ?? '') && <div className={`xdb-note ${isErr(preview) ? 'err' : ''}`}>{isErr(preview) ? preview.error : <>First row: <b>{fvText(preview) || '(empty)'}</b></>}</div>}
          <div className="xdb-note">prop("Name"), + − × ÷, == != &lt; &gt;, and/or/not, if(c, a, b), concat(), dateBetween(a, b, "days"), dateAdd(), now(), today(), round(), min(), max(), length(), contains(), empty(), formatDate()</div>
        </>)}
        <div className="sep" />
        <MenuItem onClick={() => { ctx.setView({ sort: [{ col: col.id, dir: 'asc' }] }); onClose() }}><i className="ti">↑</i>Sort ascending</MenuItem>
        <MenuItem onClick={() => { ctx.setView({ sort: [{ col: col.id, dir: 'desc' }] }); onClose() }}><i className="ti">↓</i>Sort descending</MenuItem>
        {groupable(col) && (view.type === 'table' || view.type === 'list') && (
          <MenuItem checked={view.group === col.id} onClick={() => { ctx.setView({ group: view.group === col.id ? undefined : col.id }); onClose() }}><i className="ti">▤</i>Group by {col.name}</MenuItem>
        )}
        {!ctx.locked && cols.length > 1 && <><div className="sep" /><MenuItem onClick={() => { onClose(); ctx.setColumns(cols.filter(c => c.id !== col.id)) }}><i className="ti">🗑</i>Delete column</MenuItem></>}
      </div>
    </Popover>
  )
}

/** Two-way relation, as in Notion: "Show on <other database>" adds a partner column there that
 *  stays in step (link A to B here and B shows A there). */
function TwoWay({ col, ctx, put }: { col: Column; ctx: Ctx; put: (c: Column) => void }) {
  const self = (col.db ?? ctx.db.id) === ctx.db.id
  const target = self ? ctx.db : ctx.related[col.db ?? '']
  const partner = target?.columns.find(c => c.id === col.back)
  const on = !!col.back
  return (
    <label className="xdb-twoway" title="Links made on either side show on both">
      <input type="checkbox" checked={on} onChange={e => put({ ...col, 'two-way': e.target.checked })} />
      <span>Two-way: show on {self ? 'this database too' : (target?.title || 'the other database')}
        {on && partner && <em> as “{partner.name}”</em>}</span>
    </label>
  )
}

export const blankColumn = (n: number): Column => ({ id: newId('c'), name: `Column ${n}`, type: 'text' })
