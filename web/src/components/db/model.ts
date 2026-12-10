// Databases: types, relations/rollups/formulas, and the filter, sort and group a view applies.
// The formula language is parsed here, never eval'd. Sources/Things4/Store/DBFormula.swift is the
// same language on the Mac side (what agents read), so keep the two in step.

export type ColType = 'text' | 'status' | 'select' | 'date' | 'number' | 'checkbox' | 'url' | 'person' | 'relation' | 'rollup' | 'formula'
export interface Option { name: string; color: string }
export interface Column {
  id: string; name: string; type: ColType; options?: Option[]; width?: number
  /** relation: the database it links to */ db?: string
  /** relation: its partner column in that database (two-way relations) */ back?: string
  /** sent to ask for (true) or drop (false) the partner column */ 'two-way'?: boolean
  /** rollup: relation column, column in the related database, function */ relation?: string; target?: string; fn?: RollupFn
  /** formula */ expr?: string
}
export interface Row { id: string; values: Record<string, unknown>; position: number; modified: number; 'modified-by'?: string; 'has-page'?: boolean
  /** The row page's first lines and first image (gallery cards) */ preview?: { text: string; image?: string } }
export type ViewType = 'table' | 'board' | 'calendar' | 'list' | 'gallery'
export type Op = 'is' | 'is_not' | 'contains' | 'not_contains' | 'empty' | 'not_empty' | 'before' | 'after'
export interface Rule { col: string; op: Op; value?: string }
export interface SortRule { col: string; dir: 'asc' | 'desc' }
export interface View {
  id: string; name: string; type: ViewType
  filter?: Rule[]; match?: 'and' | 'or'; sort?: SortRule[]
  /** Table and List: group rows by this column */ group?: string
  /** Board: the column cards are grouped by; Calendar: the date column */ by?: string
  collapsed?: string[]
}
export interface Template { id: string; name: string; values: Record<string, unknown>; markdown: string }
export interface DB {
  id: string; 'page-id': string; title: string; columns: Column[]; rows: Row[]; modified: number; 'modified-by'?: string
  views?: View[]; templates?: Template[]
}
export type RollupFn = 'count' | 'count_values' | 'sum' | 'average' | 'min' | 'max' | 'percent_done' | 'show'

export const TYPES: [ColType, string, string][] = [
  ['text', 'Text', 'Aa'], ['status', 'Status', '◐'], ['select', 'Select', '⌄'], ['date', 'Date', '▦'],
  ['number', 'Number', '#'], ['checkbox', 'Checkbox', '☑'], ['url', 'Link', '↗'], ['person', 'Person', '◉'],
  ['relation', 'Relation', '↗︎'], ['rollup', 'Rollup', '∑'], ['formula', 'Formula', 'ƒ']
]
export const TYPE_ICON = Object.fromEntries(TYPES.map(t => [t[0], t[2]])) as Record<ColType, string>
export const ROLLUPS: [RollupFn, string][] = [
  ['count', 'Count rows'], ['count_values', 'Count values'], ['sum', 'Sum'], ['average', 'Average'],
  ['min', 'Min'], ['max', 'Max'], ['percent_done', '% done'], ['show', 'Show values']
]
export const VIEW_TYPES: [ViewType, string, string][] = [
  ['table', 'Table', '▤'], ['board', 'Board', '▥'], ['calendar', 'Calendar', '▦'], ['list', 'List', '☰'], ['gallery', 'Gallery', '▣']
]
export const COLORS = ['gray', 'blue', 'yellow', 'green', 'orange', 'red', 'purple', 'pink', 'brown']
export const str = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v))
export const newId = (p: string) => p + Math.random().toString(36).slice(2, 10)
export const isComputed = (c: Column) => c.type === 'rollup' || c.type === 'formula'

/* ---------- Formula values ---------- */

export type FV = number | string | boolean | Date | null | FV[] | { error: string }
export const isErr = (v: FV): v is { error: string } => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDay = (s: string) => { const d = new Date(s.slice(0, 10) + 'T12:00:00'); return isNaN(+d) ? null : d }
export const fmtDay = (d: string) => { const x = parseDay(d); return x ? x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : d }

export function fvText(v: FV): string {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(fvText).join(', ')
  if (v instanceof Date) return v.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  if (isErr(v)) return '⚠ ' + v.error
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100)
  return String(v)
}
const num = (v: FV): number | null => {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof Date) return +v
  if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) return Number(v)
  return null
}
const truthy = (v: FV) => (Array.isArray(v) ? v.length > 0 : v instanceof Date ? true : !!v && !isErr(v))
const empty = (v: FV) => v === null || v === '' || (Array.isArray(v) && v.length === 0)
const asDate = (v: FV) => (v instanceof Date ? v : typeof v === 'string' ? parseDay(v) : typeof v === 'number' ? new Date(v) : null)
const flat = (a: FV[]) => a.flatMap(v => (Array.isArray(v) ? v : [v]))
const eq = (a: FV, b: FV) => (typeof a === 'number' && typeof b === 'number') || (typeof a === 'boolean' && typeof b === 'boolean') ? a === b : fvText(a).toLowerCase() === fvText(b).toLowerCase()

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string }
const OPS = ['==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '!', '(', ')', ',', '=']

function tokens(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++
      const n = Number(src.slice(i, j)); if (isNaN(n)) throw new Error(`Bad number ${src.slice(i, j)}`)
      out.push({ t: 'num', v: n }); i = j; continue
    }
    if (ch === '"' || ch === "'" || ch === '“') {
      const close = ch === '“' ? '”' : ch
      let j = i + 1, s = ''
      while (j < src.length && src[j] !== close) { if (src[j] === '\\' && j + 1 < src.length) j++; s += src[j]; j++ }
      if (j >= src.length) throw new Error('A text in quotes isn’t closed')
      out.push({ t: 'str', v: s }); i = j + 1; continue
    }
    if (/[\p{L}_]/u.test(ch)) {
      let j = i; while (j < src.length && /[\p{L}\p{N}_]/u.test(src[j])) j++
      out.push({ t: 'id', v: src.slice(i, j) }); i = j; continue
    }
    const op = OPS.find(o => src.startsWith(o, i))
    if (op) { out.push({ t: 'op', v: op === '=' ? '==' : op }); i += op.length; continue }
    throw new Error(`Unexpected “${ch}”`)
  }
  return out
}

const UNITS: Record<string, string> = { year: 'years', years: 'years', month: 'months', months: 'months', week: 'weeks', weeks: 'weeks', day: 'days', days: 'days', '': 'days', hour: 'hours', hours: 'hours', minute: 'minutes', minutes: 'minutes' }
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }

function call(f: string, a: FV[], prop: (name: string) => FV): FV {
  const arg = (i: number): FV => a[i] ?? null
  const unit = (v: FV) => { const u = UNITS[fvText(v).toLowerCase().trim()]; if (!u) throw new Error('dateBetween’s unit is days, weeks, months, years, hours or minutes'); return u }
  switch (f) {
    case 'prop': return prop(fvText(arg(0)))
    case 'concat': return a.map(fvText).join('')
    case 'join': return a.slice(1).map(fvText).join(fvText(arg(0)))
    case 'now': return new Date()
    case 'today': return startOfDay(new Date())
    case 'datebetween': {
      const x = asDate(arg(0)), y = asDate(arg(1)), u = unit(arg(2))
      if (!x || !y) return null
      if (u === 'days') return Math.round((+startOfDay(x) - +startOfDay(y)) / 86400000)
      if (u === 'hours') return Math.trunc((+x - +y) / 3600000)
      if (u === 'minutes') return Math.trunc((+x - +y) / 60000)
      if (u === 'weeks') return Math.trunc((+x - +y) / (7 * 86400000))
      let m = (x.getFullYear() - y.getFullYear()) * 12 + (x.getMonth() - y.getMonth())
      if (m > 0 && x.getDate() < y.getDate()) m--
      if (m < 0 && x.getDate() > y.getDate()) m++
      return u === 'years' ? Math.trunc(m / 12) : m
    }
    case 'dateadd': case 'datesubtract': {
      const x = asDate(arg(0)), n = num(arg(1)), u = unit(arg(2))
      if (!x || n === null) return null
      const k = f === 'dateadd' ? n : -n, d = new Date(x)
      if (u === 'days') d.setDate(d.getDate() + k); else if (u === 'weeks') d.setDate(d.getDate() + 7 * k)
      else if (u === 'months') d.setMonth(d.getMonth() + k); else if (u === 'years') d.setFullYear(d.getFullYear() + k)
      else if (u === 'hours') d.setHours(d.getHours() + k); else d.setMinutes(d.getMinutes() + k)
      return d
    }
    case 'formatdate': { const d = asDate(arg(0)); return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null }
    case 'round': { const x = num(arg(0)); if (x === null) return null; const m = 10 ** (num(arg(1)) ?? 0); return Math.round(x * m) / m }
    case 'floor': { const x = num(arg(0)); return x === null ? null : Math.floor(x) }
    case 'ceil': { const x = num(arg(0)); return x === null ? null : Math.ceil(x) }
    case 'abs': { const x = num(arg(0)); return x === null ? null : Math.abs(x) }
    case 'min': case 'max': { const ns = flat(a).map(num).filter((n): n is number => n !== null); return ns.length ? (f === 'min' ? Math.min(...ns) : Math.max(...ns)) : null }
    case 'sum': return flat(a).map(num).filter((n): n is number => n !== null).reduce((x, y) => x + y, 0)
    case 'length': { const v = arg(0); return Array.isArray(v) ? v.length : fvText(v).length }
    case 'contains': return fvText(arg(0)).toLowerCase().includes(fvText(arg(1)).toLowerCase())
    case 'empty': return empty(arg(0))
    case 'not': return !truthy(arg(0))
    case 'and': return a.every(truthy)
    case 'or': return a.some(truthy)
    case 'lower': return fvText(arg(0)).toLowerCase()
    case 'upper': return fvText(arg(0)).toUpperCase()
    case 'format': return fvText(arg(0))
    case 'tonumber': return num(arg(0))
    case 'replace': return fvText(arg(0)).split(fvText(arg(1))).join(fvText(arg(2)))
    default: throw new Error(`Unknown function ${f}()`)
  }
}

/** Parses and evaluates in one pass; if() only evaluates the branch it takes. */
export function evaluate(expr: string, prop: (name: string) => FV): FV {
  const toks = tokens(expr)
  let p = 0
  const peek = () => toks[p]
  const eat = (op: string) => { const t = toks[p]; if (t && t.t === 'op' && t.v === op) { p++; return true } return false }
  const word = (w: string) => { const t = toks[p]; if (t && t.t === 'id' && t.v.toLowerCase() === w) { p++; return true } return false }
  const expect = (op: string) => { if (!eat(op)) throw new Error(`Expected “${op}”`) }
  const or = (live: boolean): FV => { let l = and(live); while (eat('||') || word('or')) { const r = and(live); l = truthy(l) || truthy(r) } return l }
  const and = (live: boolean): FV => { let l = cmp(live); while (eat('&&') || word('and')) { const r = cmp(live); l = truthy(l) && truthy(r) } return l }
  const cmp = (live: boolean): FV => {
    const l = add(live)
    for (const op of ['==', '!=', '<=', '>=', '<', '>']) {
      if (!eat(op)) continue
      const r = add(live)
      if (op === '==') return eq(l, r)
      if (op === '!=') return !eq(l, r)
      const a = num(l), b = num(r)
      const c = a !== null && b !== null && !(typeof l === 'string' && typeof r === 'string') ? Math.sign(a - b) : fvText(l) < fvText(r) ? -1 : fvText(l) > fvText(r) ? 1 : 0
      return op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0
    }
    return l
  }
  const add = (live: boolean): FV => {
    let l = mul(live)
    for (;;) {
      if (eat('+')) { const r = mul(live); const a = num(l), b = num(r); l = a !== null && b !== null && typeof l !== 'string' && typeof r !== 'string' ? a + b : fvText(l) + fvText(r) }
      else if (eat('-')) { const r = mul(live); l = (num(l) ?? 0) - (num(r) ?? 0) }
      else return l
    }
  }
  const mul = (live: boolean): FV => {
    let l = unary(live)
    for (;;) {
      if (eat('*')) { const r = unary(live); l = (num(l) ?? 0) * (num(r) ?? 0) }
      else if (eat('/')) { const r = unary(live); const b = num(r) ?? 0; l = b === 0 ? null : (num(l) ?? 0) / b }
      else if (eat('%')) { const r = unary(live); const b = num(r) ?? 0; l = b === 0 ? null : (num(l) ?? 0) % b }
      else return l
    }
  }
  const unary = (live: boolean): FV => {
    if (eat('-')) return -(num(unary(live)) ?? 0)
    if (eat('!') || word('not')) return !truthy(unary(live))
    return primary(live)
  }
  const primary = (live: boolean): FV => {
    const t = peek()
    if (!t) throw new Error('The formula ends too soon')
    p++
    if (t.t === 'num' || t.t === 'str') return t.v
    if (t.t === 'op') { if (t.v === '(') { const v = or(live); expect(')'); return v } throw new Error(`Unexpected “${t.v}”`) }
    const name = t.v.toLowerCase()
    if (name === 'true') return true
    if (name === 'false') return false
    if (!eat('(')) throw new Error(`Unknown name “${t.v}” (use prop("${t.v}") for a column)`)
    if (name === 'if') {
      const c = truthy(or(live)); expect(',')
      const a = or(live && c); expect(',')
      const b = or(live && !c); expect(')')
      return c ? a : b
    }
    const args: FV[] = []
    if (!eat(')')) { do args.push(or(live)); while (eat(',')); expect(')') }
    return live ? call(name, args, prop) : null
  }
  const v = or(true)
  if (p !== toks.length) throw new Error('Unexpected text after the formula')
  return v
}

/* ---------- Relations, rollups and formulas for every row ---------- */

export type Related = Record<string, DB | undefined>
export const isDone = (v: unknown) => v === true || /^(true|.*done.*|.*complete.*)$/i.test(str(v))

export function cellFV(col: Column, raw: unknown): FV {
  if (raw === null || raw === undefined || raw === '') return col.type === 'checkbox' ? false : null
  if (col.type === 'number') { const n = Number(raw); return isNaN(n) ? null : n }
  if (col.type === 'checkbox') return raw === true || raw === 'true'
  if (col.type === 'date') return parseDay(str(raw))
  if (Array.isArray(raw)) return raw.map(x => str(x))
  return str(raw)
}

export const relIds = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
export const titleOf = (db: DB | undefined, r: Row | undefined) => (db && r ? str(r.values[db.columns[0]?.id ?? '']) : '')

/** relation → titles, rollup → value, formula → value, for one row. */
export function computeRow(db: DB, row: Row, related: Related): Record<string, FV> {
  const out: Record<string, FV> = {}
  const cache: Record<string, FV> = {}
  const busy = new Set<string>()
  const linked = (col: Column) => {
    const target = col.db ? (col.db === db.id ? db : related[col.db]) : undefined
    if (!target) return null
    return { db: target, rows: relIds(row.values[col.id]).map(id => target.rows.find(r => r.id === id)).filter((r): r is Row => !!r) }
  }
  const value = (col: Column): FV => {
    if (col.id in cache) return cache[col.id]
    if (busy.has(col.id)) throw new Error('A formula refers to itself')
    busy.add(col.id)
    try {
      let v: FV
      if (col.type === 'relation') {
        const l = linked(col)
        v = l ? l.rows.map(r => titleOf(l.db, r) || 'Untitled') : []
      } else if (col.type === 'rollup') {
        const rel = db.columns.find(c => c.id === col.relation)
        const l = rel && linked(rel)
        if (!l) v = null
        else {
          const t = l.db.columns.find(c => c.id === col.target)
          const raw = l.rows.map(r => (t ? r.values[t.id] : undefined))
          const vals = t ? raw.map(x => cellFV(t, x)) : []
          const ns = vals.map(num).filter((n): n is number => n !== null)
          switch (col.fn ?? 'count') {
            case 'count': v = l.rows.length; break
            case 'count_values': v = vals.filter(x => !empty(x)).length; break
            case 'sum': v = ns.reduce((a, b) => a + b, 0); break
            case 'average': v = ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : null; break
            case 'min': v = ns.length ? Math.min(...ns) : null; break
            case 'max': v = ns.length ? Math.max(...ns) : null; break
            case 'percent_done': v = l.rows.length ? Math.round(raw.filter(isDone).length / l.rows.length * 100) : null; break
            default: v = vals.filter(x => !empty(x))
          }
        }
      } else if (col.type === 'formula') {
        v = (col.expr ?? '').trim() ? evaluate(col.expr!, name => {
          const c = db.columns.find(x => x.name.toLowerCase() === name.toLowerCase())
          if (!c) throw new Error(`No column “${name}”`)
          return value(c)
        }) : null
      } else v = cellFV(col, row.values[col.id])
      cache[col.id] = v
      return v
    } finally { busy.delete(col.id) }
  }
  for (const c of db.columns) {
    if (c.type !== 'relation' && c.type !== 'rollup' && c.type !== 'formula') continue
    try { out[c.id] = value(c) } catch (e) { out[c.id] = { error: e instanceof Error ? e.message : String(e) } }
  }
  return out
}

export type Computed = Record<string, Record<string, FV>>
export function computeAll(db: DB, related: Related): Computed {
  if (!db.columns.some(c => c.type === 'relation' || c.type === 'rollup' || c.type === 'formula')) return {}
  return Object.fromEntries(db.rows.map(r => [r.id, computeRow(db, r, related)]))
}

/** What a cell holds for filtering, sorting and grouping. */
export function valueOf(col: Column, row: Row, computed: Computed): FV {
  if (col.type === 'relation' || col.type === 'rollup' || col.type === 'formula') return computed[row.id]?.[col.id] ?? null
  return cellFV(col, row.values[col.id])
}

/* ---------- Filter, sort, group ---------- */

export const OPS_FOR = (t: ColType): [Op, string][] => {
  const base: [Op, string][] = [['is', 'Is'], ['is_not', 'Is not'], ['contains', 'Contains'], ['not_contains', 'Does not contain']]
  const ends: [Op, string][] = [['empty', 'Is empty'], ['not_empty', 'Is not empty']]
  if (t === 'checkbox') return [['is', 'Is']]
  if (t === 'date' || t === 'number' || t === 'formula' || t === 'rollup') return [['is', 'Is'], ['is_not', 'Is not'], ['before', t === 'date' ? 'Is before' : 'Less than'], ['after', t === 'date' ? 'Is after' : 'More than'], ...ends]
  if (t === 'status' || t === 'select' || t === 'person') return [['is', 'Is'], ['is_not', 'Is not'], ...ends]
  return [...base, ...ends]
}
export const needsValue = (op: Op) => op !== 'empty' && op !== 'not_empty'

export function matches(rule: Rule, col: Column, row: Row, computed: Computed): boolean {
  const v = valueOf(col, row, computed)
  const want = rule.value ?? ''
  const text = fvText(v).toLowerCase(), w = want.toLowerCase()
  switch (rule.op) {
    case 'empty': return empty(v) || v === false
    case 'not_empty': return !(empty(v) || v === false)
    case 'contains': return text.includes(w)
    case 'not_contains': return !text.includes(w)
    case 'is': case 'is_not': {
      let hit: boolean
      if (col.type === 'checkbox') hit = (v === true) === (w === 'true' || w === 'checked' || w === 'yes')
      else if (v instanceof Date) hit = isoDay(v) === want.slice(0, 10)
      else if (Array.isArray(v)) hit = v.some(x => fvText(x).toLowerCase() === w)
      else hit = text === w
      return rule.op === 'is' ? hit : !hit
    }
    case 'before': case 'after': {
      if (empty(v) || !want) return false
      let a: number | null, b: number | null
      if (v instanceof Date || col.type === 'date') { a = v instanceof Date ? +startOfDay(v) : null; const d = parseDay(want); b = d ? +startOfDay(d) : null }
      else { a = num(v); b = Number(want); if (isNaN(b)) b = null }
      if (a === null || b === null) return false
      return rule.op === 'before' ? a < b : a > b
    }
  }
  return true
}

function compare(col: Column, a: FV, b: FV): number {
  const ea = empty(a), eb = empty(b)
  if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1 // empties last
  if ((col.type === 'status' || col.type === 'select') && col.options) {
    const ia = col.options.findIndex(o => o.name.toLowerCase() === fvText(a).toLowerCase())
    const ib = col.options.findIndex(o => o.name.toLowerCase() === fvText(b).toLowerCase())
    if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
  }
  const na = num(a), nb = num(b)
  if (na !== null && nb !== null && typeof a !== 'string') return na - nb
  return fvText(a).localeCompare(fvText(b), undefined, { numeric: true, sensitivity: 'base' })
}

/** The rows a view shows, in its order. */
export function viewRows(db: DB, view: View, computed: Computed): Row[] {
  const rules = (view.filter ?? []).filter(r => db.columns.some(c => c.id === r.col) && (!needsValue(r.op) || (r.value ?? '') !== ''))
  let rows = db.rows
  if (rules.length) {
    const test = (row: Row) => rules.map(r => matches(r, db.columns.find(c => c.id === r.col)!, row, computed))
    rows = rows.filter(row => (view.match === 'or' ? test(row).some(Boolean) : test(row).every(Boolean)))
  }
  const sorts = (view.sort ?? []).filter(s => db.columns.some(c => c.id === s.col))
  if (sorts.length) {
    rows = [...rows].sort((x, y) => {
      for (const s of sorts) {
        const col = db.columns.find(c => c.id === s.col)!
        const va = valueOf(col, x, computed), vb = valueOf(col, y, computed)
        const ea = empty(va), eb = empty(vb)
        if (ea !== eb) return ea ? 1 : -1 // empties stay last either way
        const c = compare(col, va, vb)
        if (c) return s.dir === 'desc' ? -c : c
      }
      return 0
    })
  }
  return rows
}

export interface Group { key: string; label: string; color?: string; rows: Row[] }
export const groupable = (c: Column) => c.type === 'status' || c.type === 'select' || c.type === 'person' || c.type === 'checkbox'
export const PEOPLE = ['You', 'Dee', 'Work', 'School', 'Career']

/** Rows split by a column's values, in the column's option order; "No value" last. */
export function groupRows(col: Column, rows: Row[], keepEmpty = true): Group[] {
  const groups: Group[] = col.type === 'checkbox'
    ? [{ key: 'true', label: 'Checked', rows: [] }, { key: 'false', label: 'Unchecked', rows: [] }]
    : (col.type === 'person' ? PEOPLE.map(p => ({ name: p, color: 'gray' })) : col.options ?? []).map(o => ({ key: o.name, label: o.name, color: o.color, rows: [] as Row[] }))
  const none: Group = { key: '', label: `No ${col.name}`, rows: [] }
  for (const r of rows) {
    const raw = r.values[col.id]
    const k = col.type === 'checkbox' ? String(raw === true || raw === 'true') : str(raw)
    const g = groups.find(x => x.key.toLowerCase() === k.toLowerCase())
    if (g) g.rows.push(r)
    else if (k && col.type !== 'checkbox') groups.push({ key: k, label: k, color: 'gray', rows: [r] })
    else none.rows.push(r)
  }
  const out = keepEmpty ? groups : groups.filter(g => g.rows.length)
  return col.type === 'checkbox' || (!keepEmpty && !none.rows.length) ? out : [...out, none]
}

export const defaultView = (): View => ({ id: 'v-table', name: 'Table', type: 'table' })
export const viewsOf = (db: DB): View[] => (db.views && db.views.length ? db.views : [defaultView()])
