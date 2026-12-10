import { useRef, useState, type MouseEvent as RME } from 'react'
import { ago } from '../../lib/dates'
import { Face } from '../Face'
import { usePop } from '../Popover'
import { Cell, ColumnMenu, Pill, PropView, blankColumn, type Ctx } from './cells'
import { startDrag, under, side } from './dnd'
import { TYPE_ICON, groupRows, groupable, isoDay, parseDay, str, type Column, type Group, type Row } from './model'

const since = (s: number) => ago(new Date(s * 1000).toISOString())
const title = (ctx: Ctx, r: Row) => str(r.values[ctx.db.columns[0]?.id ?? ''])
/** Inside the page editor ProseMirror would take a mousedown on a plain element (and select the block). */
const mine = (e: RME) => e.stopPropagation()
const onControl = (e: RME) => !!(e.target as HTMLElement).closest('button, input, a, select, textarea')

/** Values a new row needs to show up in a group (and in the view's "is" filters, as Notion does). */
function groupValue(col: Column | undefined, key: string): Record<string, unknown> {
  if (!col) return {}
  if (col.type === 'checkbox') return { [col.id]: key === 'true' }
  return key ? { [col.id]: key } : {}
}

/** Drop a row before/after another one, or at the end of a group. */
function useRowDrop(ctx: Ctx, groupCol: Column | undefined, groups: Group[], horizontal = false) {
  type Over = { row?: string; group: string; after: boolean } | null
  const [over, setOverState] = useState<Over>(null)
  const ref = useRef<Over>(null)
  const setOver = (o: Over) => { ref.current = o; setOverState(o) }
  const begin = (e: RME, row: Row) => {
    if (ctx.locked) return
    startDrag(e, {
      label: title(ctx, row),
      onMove: (x, y) => {
        const el = under(x, y, '[data-row]')
        const g = under(x, y, '[data-group]')?.dataset.group
        if (el && el.dataset.row !== row.id) setOver({ row: el.dataset.row, group: el.closest<HTMLElement>('[data-group]')?.dataset.group ?? '*', after: side(el, x, y, horizontal) })
        else if (g !== undefined && !el) setOver({ group: g, after: true })
        else if (!el) setOver(null)
      },
      onDrop: () => {
        const o = ref.current
        setOver(null)
        if (!o) return
        const g = groups.find(x => x.key === o.group) ?? groups[0]
        const list = g.rows.filter(r => r.id !== row.id)
        let i = o.row ? list.findIndex(r => r.id === o.row) : list.length
        if (i < 0) i = list.length
        else if (o.row && o.after) i++
        const sameGroup = g.rows.some(r => r.id === row.id)
        ctx.placeRow(row, list, i, groupCol && !sameGroup ? (groupCol.type === 'checkbox' ? { [groupCol.id]: g.key === 'true' } : { [groupCol.id]: g.key || null }) : undefined)
      },
      onEnd: () => setOver(null)
    })
  }
  const cls = (r: Row) => (over?.row === r.id ? (over.after ? 'drop-after' : 'drop-before') : '')
  return { begin, over, cls }
}

function GroupHead({ ctx, col, g, children }: { ctx: Ctx; col: Column; g: Group; children?: React.ReactNode }) {
  const collapsed = ctx.view.collapsed?.includes(g.key) ?? false
  const toggle = () => ctx.setView({ collapsed: collapsed ? (ctx.view.collapsed ?? []).filter(k => k !== g.key) : [...(ctx.view.collapsed ?? []), g.key] })
  return (
    <div className="xdb-ghead">
      <button className={`xdb-caret ${collapsed ? '' : 'down'}`} onClick={toggle} title={collapsed ? 'Show' : 'Hide'}>▸</button>
      {g.key && col.type !== 'checkbox' ? <Pill col={col} name={g.label} /> : <span className="xdb-glabel">{g.label}</span>}
      <span className="xdb-count">{g.rows.length}</span>
      {children}
      {!ctx.locked && <button className="xdb-gadd" title="New row in this group" onClick={() => ctx.addRow(groupValue(col, g.key), true)}>+</button>}
    </div>
  )
}

/* ---------- Table ---------- */

export function TableView({ ctx }: { ctx: Ctx }) {
  const { db, view, rows, locked } = ctx
  const [widths, setWidths] = useState<Record<string, number>>({})
  const [overCol, setOverColState] = useState<{ id: string; after: boolean } | null>(null)
  const overColRef = useRef<{ id: string; after: boolean } | null>(null)
  const setOverCol = (o: { id: string; after: boolean } | null) => { overColRef.current = o; setOverColState(o) }
  const groupCol = view.group ? db.columns.find(c => c.id === view.group && groupable(c)) : undefined
  const groups: Group[] = groupCol ? groupRows(groupCol, rows, false) : [{ key: '*', label: '', rows }]
  const sorted = !!view.sort?.length
  const drop = useRowDrop(ctx, groupCol, groups)
  const width = (c: Column, i: number) => widths[c.id] ?? c.width ?? (i === 0 ? 260 : 170)
  const total = db.columns.reduce((n, c, i) => n + width(c, i), 0) + (locked ? 0 : 34) + 150

  const dragCol = (e: RME, col: Column) => {
    if (locked) return
    mine(e)
    startDrag(e, {
      label: col.name,
      onMove: (x, y) => { const th = under(x, y, 'th[data-col]'); setOverCol(th && th.dataset.col !== col.id ? { id: th.dataset.col!, after: side(th, x, y, true) } : null) },
      onDrop: () => {
        const o = overColRef.current
        setOverCol(null)
        if (!o) return
        const rest = db.columns.filter(c => c.id !== col.id)
        const at = rest.findIndex(c => c.id === o.id)
        const i = at < 0 ? rest.length : at + (o.after ? 1 : 0)
        ctx.setColumns([...rest.slice(0, i), col, ...rest.slice(i)])
      },
      onEnd: () => setOverCol(null)
    })
  }
  const resize = (e: RME, col: Column, i: number) => {
    e.preventDefault(); mine(e)
    const start = e.clientX, w0 = width(col, i)
    let w = w0
    const move = (ev: MouseEvent) => { w = Math.max(80, Math.round(w0 + ev.clientX - start)); setWidths(x => ({ ...x, [col.id]: w })) }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); document.body.classList.remove('xdb-resizing')
      if (w !== w0) ctx.setColumns(db.columns.map(c => (c.id === col.id ? { ...c, width: w } : c)))
      setTimeout(() => setWidths(x => { const { [col.id]: _, ...rest } = x; return rest }), 400)
    }
    document.body.classList.add('xdb-resizing')
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }

  const body = (g: Group) => g.rows.map(r => (
    <tr key={r.id} data-row={r.id} className={drop.cls(r)}>
      {db.columns.map((c, i) => (
        <td key={c.id} className={`t-${c.type} ${i === 0 ? 'first' : ''}`}>
          {i === 0 ? (
            <div className="xdb-firstin">
              {!locked && !sorted && <button className="xdb-handle" title="Drag to move" onMouseDownCapture={e => { mine(e); drop.begin(e, r) }}>⋮⋮</button>}
              {r['has-page'] && <span className="xdb-doc" title="Has notes">▤</span>}
              <Cell col={c} row={r} value={r.values[c.id]} ctx={ctx} onSet={v => ctx.setCell(r, c, v)} />
              <button className="xdb-open" title="Open as a page" onClick={() => ctx.openRow(r.id)}>Open</button>
            </div>
          ) : <Cell col={c} row={r} value={r.values[c.id]} ctx={ctx} onSet={v => ctx.setCell(r, c, v)} />}
        </td>
      ))}
      {!locked && <td className="add" />}
      <td className="who"><div className="whoin">
        {r['modified-by'] && <Face who={r['modified-by']} size="s" title={r['modified-by']} />}<span>{since(r.modified)}</span>
        {!locked && <button className="xdb-del" title="Delete row" onClick={() => ctx.deleteRow(r)}>×</button>}
      </div></td>
    </tr>
  ))
  const colspan = db.columns.length + (locked ? 1 : 2)

  return (
    <div className="xdb-scroll">
      <table className="xdb-table fixed" style={{ width: total }}>
        <colgroup>
          {db.columns.map((c, i) => <col key={c.id} style={{ width: width(c, i) }} />)}
          {!locked && <col style={{ width: 34 }} />}
          <col style={{ width: 150 }} />
        </colgroup>
        <thead>
          <tr>
            {db.columns.map((c, i) => (
              <ColumnHead key={c.id} col={c} ctx={ctx} cls={overCol?.id === c.id ? (overCol.after ? 'drop-right' : 'drop-left') : ''}
                onDragStart={e => dragCol(e, c)} onResize={e => resize(e, c, i)} />
            ))}
            {!locked && <th className="add"><button title="Add a column" onClick={() => ctx.setColumns([...db.columns, blankColumn(db.columns.length + 1)])}>+</button></th>}
            <th className="who">Updated</th>
          </tr>
        </thead>
        {groups.map(g => {
          const hidden = groupCol && view.collapsed?.includes(g.key)
          return (
            <tbody key={g.key} data-group={g.key}>
              {groupCol && <tr className="xdb-grow"><td colSpan={colspan}><GroupHead ctx={ctx} col={groupCol} g={g} /></td></tr>}
              {!hidden && body(g)}
            </tbody>
          )
        })}
      </table>
      {!locked && <button className="xdb-add" onClick={() => ctx.addRow({}, false)}>+ New row</button>}
      {!db.rows.length && <div className="xdb-empty">Nothing here yet. Add a row, drop a file here, or ask an agent to fill it in.</div>}
      {!!db.rows.length && !rows.length && <div className="xdb-empty">No rows match this view’s filters.</div>}
    </div>
  )
}

function ColumnHead({ col, ctx, cls, onDragStart, onResize }: { col: Column; ctx: Ctx; cls: string; onDragStart: (e: RME) => void; onResize: (e: RME) => void }) {
  const [anchor, open, close] = usePop()
  const sort = ctx.view.sort?.find(s => s.col === col.id)
  return (
    <th data-col={col.id} className={cls}>
      <button className="xdb-col" onMouseDownCapture={onDragStart} onClick={e => open(e.currentTarget)}>
        <i>{TYPE_ICON[col.type]}</i><span className="nm">{col.name}</span>{sort && <span className="xdb-sortic">{sort.dir === 'asc' ? '↑' : '↓'}</span>}
      </button>
      {!ctx.locked && <span className="xdb-resize" onMouseDownCapture={onResize} />}
      {anchor && <ColumnMenu anchor={anchor} col={col} ctx={ctx} onClose={close} />}
    </th>
  )
}

/* ---------- Board ---------- */

export const boardColumn = (ctx: Pick<Ctx, 'db' | 'view'>) => {
  const ok = (c: Column) => c.type === 'status' || c.type === 'select' || c.type === 'person'
  return ctx.db.columns.find(c => c.id === ctx.view.by && ok(c)) ?? ctx.db.columns.find(ok)
}

function Card({ ctx, r, cls, onDown, compact, skip }: { ctx: Ctx; r: Row; cls: string; onDown: (e: RME) => void; compact?: boolean; skip?: string }) {
  const props = ctx.db.columns.slice(1).filter(c => c.id !== skip)
  return (
    <div className={`xdb-card ${cls}`} data-row={r.id} role="button" tabIndex={0}
      onMouseDownCapture={e => { if (!onControl(e)) { mine(e); onDown(e) } }}
      onClick={() => ctx.openRow(r.id)} onKeyDown={e => { if (e.key === 'Enter') ctx.openRow(r.id) }}>
      {!compact && <CardPreview r={r} />}
      <div className="xdb-card-title">{title(ctx, r) || <span className="muted">Untitled</span>}</div>
      <div className="xdb-card-props">{props.map(c => <PropView key={c.id} col={c} row={r} ctx={ctx} />)}</div>
    </div>
  )
}

/** The top of a gallery card: the row page's first image, or its first lines, as in Notion's "Page content" preview. */
function CardPreview({ r }: { r: Row }) {
  const p = r.preview
  if (p?.image) return <div className="xdb-card-top img"><img src={p.image} alt="" loading="lazy" draggable={false} /></div>
  if (p?.text) return <div className="xdb-card-top text"><div className="xdb-card-lines">{p.text.split('\n').map((l, i) => <p key={i}>{l}</p>)}</div></div>
  return <div className="xdb-card-top">{r['has-page'] ? <span title="Has notes">▤</span> : null}</div>
}

export function BoardView({ ctx }: { ctx: Ctx }) {
  const { db, rows, locked } = ctx
  const by = boardColumn(ctx)
  const groups = by ? groupRows(by, rows, true) : []
  const drop = useRowDrop(ctx, by, groups)
  if (!by) return <div className="xdb-empty pad">A board groups cards by a Status, Select or Person column. Add one, then pick it in this view’s settings.</div>
  return (
    <div className="xdb-board">
      {groups.map(g => (
        <div key={g.key} className={`xdb-bcol ${drop.over && !drop.over.row && drop.over.group === g.key ? 'drop-in' : ''}`} data-group={g.key}>
          <div className="xdb-bhead">{g.key ? <Pill col={by} name={g.label} /> : <span className="xdb-glabel">{g.label}</span>}<span className="xdb-count">{g.rows.length}</span></div>
          {g.rows.map(r => <Card key={r.id} ctx={ctx} r={r} cls={drop.cls(r)} compact skip={by.id} onDown={e => drop.begin(e, r)} />)}
          {!locked && <button className="xdb-badd" onClick={() => ctx.addRow(groupValue(by, g.key), true)}>+ New</button>}
        </div>
      ))}
      {!db.rows.length && <div className="xdb-empty">Nothing here yet.</div>}
    </div>
  )
}

/* ---------- Calendar ---------- */

export const calendarColumn = (ctx: Pick<Ctx, 'db' | 'view'>) =>
  ctx.db.columns.find(c => c.id === ctx.view.by && c.type === 'date') ?? ctx.db.columns.find(c => c.type === 'date')

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function CalendarView({ ctx }: { ctx: Ctx }) {
  const { rows, locked } = ctx
  const by = calendarColumn(ctx)
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [over, setOver] = useState<string | null>(null)
  if (!by) return <div className="xdb-empty pad">A calendar places rows by a Date column. Add one to see this view.</div>
  const start = new Date(month); start.setDate(1 - ((month.getDay() + 6) % 7))
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d })
  const weeks = days[35].getMonth() !== month.getMonth() ? 5 : 6
  const today = isoDay(new Date())
  const on = new Map<string, Row[]>()
  for (const r of rows) { const d = parseDay(str(r.values[by.id])); if (d) { const k = isoDay(d); on.set(k, [...(on.get(k) ?? []), r]) } }
  const undated = rows.filter(r => !parseDay(str(r.values[by.id]))).length
  const shift = (n: number) => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1))
  const drag = (e: RME, r: Row) => {
    if (locked || onControl(e)) return
    mine(e)
    startDrag(e, {
      label: title(ctx, r),
      onMove: (x, y) => setOver(under(x, y, '[data-day]')?.dataset.day ?? null),
      onDrop: (x, y) => { const day = under(x, y, '[data-day]')?.dataset.day; setOver(null); if (day && day !== str(r.values[by.id]).slice(0, 10)) ctx.setCell(r, by, day) },
      onEnd: () => setOver(null)
    })
  }
  return (
    <div className="xdb-cal">
      <div className="xdb-calbar">
        <b>{MONTHS[month.getMonth()]} {month.getFullYear()}</b>
        <span className="muted">{undated ? `${undated} without a ${by.name.toLowerCase()}` : ''}</span>
        <span className="grow" />
        <button onClick={() => shift(-1)} title="Previous month">‹</button>
        <button onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)) }}>Today</button>
        <button onClick={() => shift(1)} title="Next month">›</button>
      </div>
      <div className="xdb-calgrid">
        {DOW.map(d => <div key={d} className="xdb-dow">{d}</div>)}
        {days.slice(0, weeks * 7).map(d => {
          const k = isoDay(d)
          return (
            <div key={k} data-day={k} className={`xdb-day ${d.getMonth() !== month.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''} ${over === k ? 'drop-in' : ''}`}>
              <div className="xdb-dayhead">
                {!locked && <button className="xdb-dayadd" title="New row on this day" onClick={() => ctx.addRow({ [by.id]: k }, true)}>+</button>}
                <span className="n">{d.getDate() === 1 ? `${MONTHS[d.getMonth()].slice(0, 3)} 1` : d.getDate()}</span>
              </div>
              {(on.get(k) ?? []).map(r => (
                <div key={r.id} className="xdb-ev" data-row={r.id} role="button" onMouseDownCapture={e => drag(e, r)} onClick={() => ctx.openRow(r.id)}>
                  {title(ctx, r) || 'Untitled'}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------- List ---------- */

export function ListView({ ctx }: { ctx: Ctx }) {
  const { db, view, rows, locked } = ctx
  const groupCol = view.group ? db.columns.find(c => c.id === view.group && groupable(c)) : undefined
  const groups: Group[] = groupCol ? groupRows(groupCol, rows, false) : [{ key: '*', label: '', rows }]
  const drop = useRowDrop(ctx, groupCol, groups)
  const sorted = !!view.sort?.length
  return (
    <div className="xdb-list">
      {groups.map(g => (
        <div key={g.key} data-group={g.key} className="xdb-lgroup">
          {groupCol && <GroupHead ctx={ctx} col={groupCol} g={g} />}
          {!(groupCol && view.collapsed?.includes(g.key)) && g.rows.map(r => (
            <div key={r.id} data-row={r.id} className={`xdb-li ${drop.cls(r)}`} role="button" onClick={() => ctx.openRow(r.id)}>
              {!locked && !sorted && <button className="xdb-handle" title="Drag to move" onClick={e => e.stopPropagation()} onMouseDownCapture={e => { mine(e); drop.begin(e, r) }}>⋮⋮</button>}
              <span className="xdb-li-ic">▤</span>
              <span className="xdb-li-t">{title(ctx, r) || <span className="muted">Untitled</span>}</span>
              <span className="xdb-li-props">{db.columns.slice(1).filter(c => c.id !== groupCol?.id).map(c => <PropView key={c.id} col={c} row={r} ctx={ctx} />)}</span>
            </div>
          ))}
        </div>
      ))}
      {!locked && <button className="xdb-add" onClick={() => ctx.addRow({}, true)}>+ New</button>}
      {!!db.rows.length && !rows.length && <div className="xdb-empty">No rows match this view’s filters.</div>}
    </div>
  )
}

/* ---------- Gallery ---------- */

export function GalleryView({ ctx }: { ctx: Ctx }) {
  const { rows, view, locked } = ctx
  const groups: Group[] = [{ key: '*', label: '', rows }]
  const drop = useRowDrop(ctx, undefined, groups, true)
  const sorted = !!view.sort?.length
  return (
    <div className="xdb-gallery" data-group="*">
      {rows.map(r => <Card key={r.id} ctx={ctx} r={r} cls={drop.cls(r)} onDown={e => { if (!sorted) drop.begin(e, r) }} />)}
      {!locked && <button className="xdb-gnew" onClick={() => ctx.addRow({}, true)}>+ New</button>}
    </div>
  )
}
