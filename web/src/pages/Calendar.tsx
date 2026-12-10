import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { addDays, dayString, MONTHS, startOfToday, WD } from '../lib/dates'
import type { CalendarEvent, Task } from '../lib/types'
import { Face } from '../components/Face'
import { Checkbox } from '../components/TaskRow'
import { Popover, usePop } from '../components/Popover'
import { openInTide, tideLink } from '../lib/tide'

// The Calendar page (design v1, screens 7–8): Week by default, Day and Month; meetings, classes,
// Dee's plan and timed to-dos on one grid. Dee's proposals are outlined until you accept them.
// The rail: a mini month, what's next today and how the day is filling up, to-dos not yet given a time
// (drag them in), and the calendars to show tucked into one button at the bottom.

type View = 'day' | 'week' | 'month'
interface Block { id: string; day: string; kind: string; title: string; start: string; end: string; reason: string; state: 'proposed' | 'accepted' | 'dropped'; conflict?: string; link?: string; note?: string; proposal: string }
interface Proposal { id: string; blocks: Omit<Block, 'proposal'>[]; summary?: string; stale?: boolean }
interface Cal { id: string; title: string; account: string; color: string; shown: boolean }

const HOUR = 48               // px per hour
const FIRST = 6, LAST = 24    // hours shown
const KIND_CLASS: Record<string, string> = {
  work: 'k-work', class: 'k-class', study: 'k-study', todo: 'k-todo', focus: 'k-work', rest: 'k-rest',
  personal: 'k-personal', meal: 'k-meal', workout: 'k-move', routine: 'k-move'
}
/** Minutes after midnight, local time: the planner sends ISO times (2026-12-10T05:00:00Z), older ones "HH:MM". */
const mins = (t: string) => { if (t.includes('T')) { const d = new Date(t); return d.getHours() * 60 + d.getMinutes() } const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0) }
const isoMins = (iso: string) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes() }
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7))
/** Dee's plan for a day. Tests (window.__thingsDryRun) answer from window.__thingsPlan and never reach Dee. */
const planFor = (day: string) => {
  const w = window as unknown as { __thingsDryRun?: boolean; __thingsPlan?: Record<string, Proposal> }
  if (w.__thingsDryRun) return Promise.resolve({ proposal: w.__thingsPlan?.[day] ?? null })
  return api<{ proposal: Proposal | null }>('GET', `/plain/api/mac/plan?day=${day}`)
}
/** A study block's Tide link: Wren puts it in the block's link or its notes (a `tide://` line). */
const blockTide = (b: { link?: string; note?: string }) => tideLink(b.link, b.note)

export function CalendarPage() {
  const { state, openPeek, refresh, toast } = useWS()
  const [view, setView] = useState<View>('week')
  const [anchor, setAnchor] = useState(startOfToday())
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [planNote, setPlanNote] = useState<string | null>(null)
  const [planning, setPlanning] = useState(false)
  const [cals, setCals] = useState<Cal[]>([])
  const [calsKnown, setCalsKnown] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)

  const days = useMemo(() => {
    if (view === 'day') return [anchor]
    if (view === 'week') { const m = mondayOf(anchor); return Array.from({ length: 7 }, (_, i) => addDays(m, i)) }
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1), start = mondayOf(first)
    return Array.from({ length: 42 }, (_, i) => addDays(start, i))
  }, [view, anchor])
  const from = dayString(days[0]), to = dayString(days[days.length - 1])

  const load = useCallback(async () => {
    api<CalendarEvent[]>('GET', `/events?from=${from}&to=${to}`).then(setEvents, () => setEvents([]))
    api<Cal[]>('GET', '/calendars').then(c => { setCals(c); setCalsKnown(true) }, () => { setCals([]); setCalsKnown(true) })
    if (view === 'month') return
    // Dee's plan: the newest proposal covering each day.
    const seen = new Map<string, Block>()
    let failed: string | null = null
    await Promise.all(days.map(d => planFor(dayString(d)).then(r => {
      // Only this day's blocks from this day's newest proposal: older proposals' blocks never mix in.
      for (const b of r.proposal?.blocks ?? []) if (b.day === dayString(d) && b.state !== 'dropped') seen.set(b.id, { ...b, proposal: r.proposal!.id })
    }, (e: Error & { status?: number }) => { failed = e.status === 503 ? 'Dee’s planner isn’t running.' : e.status === 501 ? 'Dee’s engine is too old to plan.' : null })))
    setBlocks([...seen.values()].filter(b => b.day >= from && b.day <= to))
    setPlanNote(failed)
  }, [from, to, view]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  useEffect(() => { if (scroller.current && view !== 'month') scroller.current.scrollTop = (8 - FIRST) * HOUR }, [view])

  const proposed = blocks.filter(b => b.state === 'proposed')
  const acceptAll = async () => {
    const ids = [...new Set(proposed.map(b => b.proposal))]
    for (const id of ids) {
      const r = await api<{ text?: string }>('POST', '/plain/api/mac/plan/apply', { id }).catch((e: Error) => ({ text: e.message }))
      if (r.text) toast(r.text)
    }
    load(); refresh()
  }
  const acceptOne = async (b: Block) => {
    const r = await api<{ text?: string }>('POST', '/plain/api/mac/plan/apply', { id: b.proposal, ids: [b.id] }).catch((e: Error) => ({ text: e.message }))
    if (r.text) toast(r.text)
    load(); refresh()
  }
  const planWeek = async () => {
    setPlanning(true)
    const m = mondayOf(anchor)
    const start = dayString(m < startOfToday() ? startOfToday() : m), end = dayString(addDays(m, 6))
    await api('POST', '/plain/api/mac/plan', { from: start, to: end }).catch((e: Error) => toast(e.message))
    setPlanning(false); load()
  }

  // Timed to-dos: the ones with a reminder on a shown day.
  const timed = state.tasks.filter(t => t.status === 'open' && t.reminder && days.some(d => dayString(d) === t.reminder!.slice(0, 10)))
  const unscheduled = state.tasks.filter(t => t.status === 'open' && t.type === 'to-do' && !t.reminder && (t.list === 'today' || t.list === 'evening'))
  const drop = async (e: React.DragEvent, d: Date) => {
    const id = e.dataTransfer.getData('text/x-things-task'); if (!id) return
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const m = Math.round(((e.clientY - r.top) / HOUR * 60 + FIRST * 60) / 15) * 15
    await api('PATCH', `/tasks/${id}`, { when: dayString(d), reminder: `${dayString(d)}@${hm(Math.max(0, Math.min(m, 23 * 60 + 45)))}` })
    refresh()
  }

  const title = view === 'month' ? `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`
    : view === 'day' ? `${WD[anchor.getDay()]} ${anchor.getDate()} ${MONTHS[anchor.getMonth()]}`
    : (() => { const a = days[0], b = days[6]; return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${MONTHS[a.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MONTHS[b.getMonth()].slice(0, 3)}` })()
  const step = (n: number) => setAnchor(a => view === 'month' ? new Date(a.getFullYear(), a.getMonth() + n, 1) : addDays(a, n * (view === 'week' ? 7 : 1)))
  const today = dayString(startOfToday())

  return (
    <div className="xcal">
      <div className="xcal-main">
        <div className="xcal-head">
          <h1>{title}</h1>
          <span className="grow" />
          <div className="xcal-seg">{(['day', 'week', 'month'] as const).map(v => <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
          <button className="xcal-nav" title="Earlier" onClick={() => step(-1)}>‹</button>
          <button className="xcal-today" onClick={() => setAnchor(startOfToday())}>Today</button>
          <button className="xcal-nav" title="Later" onClick={() => step(1)}>›</button>
          {view !== 'month' && <button className="xcal-plan" disabled={planning} onClick={planWeek}><Face who="Dee" size="s" />{planning ? 'Dee is planning…' : 'Plan my week'}</button>}
        </div>
        {proposed.length > 0 && (
          <div className="xcal-banner">
            <Face who="Dee" size="s" /><span>Dee proposed {proposed.length} block{proposed.length === 1 ? '' : 's'} {view === 'week' ? 'this week' : 'today'}. They’re outlined until you accept.</span>
            <span className="grow" /><button onClick={acceptAll}>Accept all</button>
          </div>
        )}
        {planNote && <div className="xcal-note">{planNote}</div>}
        {!calsKnown ? null : !cals.some(c => c.shown) ? (
          <div className="xcal-empty" data-empty>
            <span><b>No calendar connected.</b> Show your Mac’s calendars here, beside your to-dos, so Dee can plan around your meetings.</span>
            <button className="tbtn" onClick={() => { const w = window as unknown as { __thingsSettings?: (s: string) => void }; w.__thingsSettings?.('calendar') }}>Connect calendar</button>
          </div>
        ) : !events.length && !timed.length && !blocks.length && view !== 'month' ? (
          <div className="xcal-empty" data-empty>
            <span><b>Nothing on your calendar {view === 'week' ? 'this week' : 'this day'}.</b> Drag a to-do from the right onto a time to block it out, or let Dee plan it.</span>
            <button className="tbtn" disabled={planning} onClick={planWeek}>Plan my week</button>
          </div>
        ) : null}

        {view === 'month' ? (
          <div className="xcal-month">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="dow">{d}</div>)}
            {days.map(d => {
              const k = dayString(d), evs = events.filter(e => e.start.slice(0, 10) === k || dayString(new Date(e.start)) === k)
              const due = state.tasks.filter(t => t.status === 'open' && (t.deadline === k || t['start-date'] === k))
              return (
                <button key={k} className={`cell ${d.getMonth() !== anchor.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''}`} onClick={() => { setAnchor(d); setView('day') }}>
                  <span className="n">{d.getDate()}</span>
                  {evs.slice(0, 3).map(e => <span key={e.id} className="ev"><i style={{ background: e.color }} />{e.title}</span>)}
                  {due.slice(0, Math.max(0, 3 - evs.length)).map(t => <span key={t.id} className="ev todo">☐ {t.title}</span>)}
                  {evs.length + due.length > 3 && <span className="more">{evs.length + due.length - 3} more</span>}
                </button>
              )
            })}
          </div>
        ) : (<>
          <div className="xcal-cols" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` }}>
            <div />
            {days.map(d => <div key={dayString(d)} className={`dh ${dayString(d) === today ? 'today' : ''}`}><span>{WD[d.getDay()].slice(0, 3)}</span><b>{d.getDate()}</b></div>)}
            <div className="ad-l">all-day</div>
            {days.map(d => (
              <div key={'ad' + dayString(d)} className="ad">
                {events.filter(e => e['all-day'] && e.start.slice(0, 10) <= dayString(d) && e.end.slice(0, 10) > dayString(d)).map(e => <span key={e.id} className="ade" style={{ background: e.color }}>{e.title}</span>)}
              </div>
            ))}
          </div>
          <div className="xcal-grid" ref={scroller}>
            <div className="xcal-cols body" style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))`, height: (LAST - FIRST) * HOUR }}>
              <div className="hours">{Array.from({ length: LAST - FIRST }, (_, i) => <span key={i} style={{ top: i * HOUR }}>{i + FIRST === 12 ? '12 PM' : i + FIRST > 12 ? `${i + FIRST - 12} PM` : `${i + FIRST} AM`}</span>)}</div>
              {days.map(d => {
                const k = dayString(d)
                const evs = events.filter(e => !e['all-day'] && dayString(new Date(e.start)) === k)
                const bs = blocks.filter(b => b.day === k)
                const ts = timed.filter(t => t.reminder!.slice(0, 10) === k)
                const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes()
                // Overlapping items sit side by side in lanes, as in Calendar.
                const items = [
                  ...evs.map(e => ({ key: 'e' + e.id, s: isoMins(e.start), e: Math.max(isoMins(e.start) + 15, isoMins(e.end)) })),
                  ...bs.map(b => ({ key: 'b' + b.id, s: mins(b.start), e: Math.max(mins(b.start) + 15, mins(b.end)) })),
                  ...ts.map(t => ({ key: 't' + t.id, s: isoMins(t.reminder!), e: isoMins(t.reminder!) + Math.max(20, t.estimate_minutes ?? 30) }))
                ]
                const lane = lanes(items)
                const at = (key: string): React.CSSProperties => { const l = lane.get(key); return l ? { left: `calc(${(l.i / l.n) * 100}% + 2px)`, width: `calc(${100 / l.n}% - 4px)`, right: 'auto' } : {} }
                return (
                  <div key={k} className={`xday ${k === today ? 'today' : ''}`} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, d)}>
                    {Array.from({ length: LAST - FIRST }, (_, i) => <i key={i} className="hl" style={{ top: i * HOUR }} />)}
                    {evs.map(e => <EventBox key={e.id} e={e} place={at('e' + e.id)} />)}
                    {bs.map(b => <PlanBox key={b.id} b={b} place={at('b' + b.id)} onAccept={() => acceptOne(b)} />)}
                    {ts.map(t => {
                      const s = isoMins(t.reminder!), len = Math.max(20, t.estimate_minutes ?? 30)
                      return (
                        <div key={t.id} className="xblk k-todo filled" style={{ top: (s / 60 - FIRST) * HOUR, height: (len / 60) * HOUR - 2, ...at('t' + t.id) }} onClick={() => openPeek(t.id)}>
                          <span className="tt"><span onClick={e => e.stopPropagation()}><Checkbox task={t} /></span> {t.title}</span>
                        </div>
                      )
                    })}
                    {k === today && nowM >= FIRST * 60 && <div className="now" style={{ top: (nowM / 60 - FIRST) * HOUR }} />}
                  </div>
                )
              })}
            </div>
          </div>
        </>)}
      </div>

      <aside className="xcal-rail">
        <MiniMonth anchor={anchor} onPick={d => setAnchor(d)} />
        <TodayRail tasks={state.tasks} openPeek={openPeek} />
        <div className="rh">Not scheduled<span>{unscheduled.length}</span></div>
        {unscheduled.length ? <div className="muted small" style={{ marginBottom: 6 }}>Drag one onto the calendar to give it a time.</div>
          : <div className="muted small">Every to-do for today has a time.</div>}
        {unscheduled.map((t: Task) => (
          <div key={t.id} className="uns" draggable onDragStart={e => e.dataTransfer.setData('text/x-things-task', t.id)} onClick={() => openPeek(t.id)}>
            <span className="grip">⋮⋮</span><span className="t">{t.title}</span>{t.estimate_minutes ? <span className="m">{t.estimate_minutes}m</span> : null}
          </div>
        ))}
        <span className="grow" />
        <CalendarsButton cals={cals} hint={state.preferences ? 'Turn on calendars in Settings › Calendar.' : ''}
          onToggle={async (c, shown) => { setCals(await api<Cal[]>('PATCH', `/calendars/${encodeURIComponent(c.id)}`, { shown })); load() }} />
      </aside>
    </div>
  )
}

function EventBox({ e, place }: { e: CalendarEvent; place: React.CSSProperties }) {
  const [anchor, open, close] = usePop()
  const s = isoMins(e.start), en = Math.max(s + 15, isoMins(e.end))
  const tide = tideLink(e.tide)
  return (<>
    <div className={`xblk ev ${en - s < 30 ? 'short' : ''} ${tide ? 'tide' : ''}`} data-tide={tide} title={tide ? `${e.title} · ${hm(s)}–${hm(en)} · opens in Tide` : `${e.title} · ${hm(s)}–${hm(en)}`}
      style={{ top: (s / 60 - FIRST) * HOUR, height: ((en - s) / 60) * HOUR - 2, ['--c' as string]: e.color, ...place }}
      onClick={ev => tide ? openInTide(tide, e.title) : open(ev.currentTarget)}>
      <span className="tt" style={clamp(((en - s) / 60) * HOUR - 2, en - s >= 45)}>{e.title}</span>{en - s >= 45 && !tide && <span className="tm">{hm(s)}–{hm(en)}</span>}
      {/* A study block shows Open in Tide where the time goes (the time is in its tooltip). */}
      {tide && <TideButton link={tide} title={e.title} short={en - s < 45} />}
    </div>
    {anchor && <Popover anchor={anchor} onClose={close}><div className="xcal-pop"><b>{e.title}</b><span>{hm(s)}–{hm(en)} · {e.calendar}</span></div></Popover>}
  </>)
}

/** "Open in Tide" on a study block: Tide opens on that block's lesson. */
function TideButton({ link, title, short }: { link: string; title: string; short?: boolean }) {
  // Short blocks have room for a mark only (the block itself opens Tide, or its card does).
  if (short) return <span className="xtide-mark" aria-label="Opens in Tide">↗</span>
  return <button className="xtide" title="Open in Tide" onClick={ev => { ev.stopPropagation(); openInTide(link, title) }}>Open in Tide ↗</button>
}

function PlanBox({ b, place, onAccept }: { b: Block; place: React.CSSProperties; onAccept: () => void }) {
  const [anchor, open, close] = usePop()
  const s = mins(b.start), en = Math.max(s + 15, mins(b.end))
  const tide = blockTide(b)
  // A study block in your plan opens Tide; a proposed one opens its card first (it still needs your yes).
  const direct = tide && b.state !== 'proposed'
  return (<>
    <div className={`xblk plan ${KIND_CLASS[b.kind] ?? 'k-work'} ${b.state === 'proposed' ? 'proposed' : 'filled'} ${b.conflict ? 'conflict' : ''} ${en - s < 30 ? 'short' : ''} ${tide ? 'tide' : ''}`}
      data-tide={tide} title={`${b.title} · ${hm(s)}–${hm(en)}${direct ? ' · opens in Tide' : ''}`} style={{ top: (s / 60 - FIRST) * HOUR, height: ((en - s) / 60) * HOUR - 2, ...place }}
      onClick={ev => direct ? openInTide(tide, b.title) : open(ev.currentTarget)}>
      <span className="tt" style={clamp(((en - s) / 60) * HOUR - 2, en - s >= 45)}>{b.title}</span>{en - s >= 45 && !tide && <span className="tm">{hm(s)}–{hm(en)}</span>}
      {/* A study block shows Open in Tide where the time goes (the time is in its tooltip). */}
      {tide && <TideButton link={tide} title={b.title} short={en - s < 45} />}
    </div>
    {anchor && (
      <Popover anchor={anchor} onClose={close} width={300}>
        <div className="xcal-pop">
          <b>{b.title}</b><span>{hm(s)}–{hm(en)} · {b.state === 'proposed' ? 'proposed by Dee' : 'in your plan'}</span>
          {b.reason && <p>{b.reason}</p>}
          {b.conflict && <p className="bad">{b.conflict}</p>}
          {(b.state === 'proposed' || tide) && (
            <div className="xcal-pop-acts">
              {b.state === 'proposed' && <button className="xs-btn pri" onClick={() => { close(); onAccept() }}>Accept this block</button>}
              {tide && <button className="xs-btn" onClick={() => { close(); openInTide(tide, b.title) }}>Open in Tide</button>}
            </div>
          )}
        </div>
      </Popover>
    )}
  </>)
}

/** How many title lines fit in a block of this height (with the time line when it's shown), so short
 *  blocks show one clean line instead of half a second line cut by the next block's border. */
function clamp(heightPx: number, withTime: boolean): React.CSSProperties {
  const lines = Math.max(1, Math.floor((heightPx - 6 - (withTime ? 15 : 0)) / 15.6))
  return { WebkitLineClamp: lines, ...(lines === 1 ? { whiteSpace: 'nowrap', display: 'block', textOverflow: 'ellipsis' } : {}) } as React.CSSProperties
}

/** Lanes for overlapping items: each gets its lane index and how many lanes its cluster needs. */
function lanes(items: { key: string; s: number; e: number }[]) {
  const out = new Map<string, { i: number; n: number }>()
  const sorted = [...items].sort((a, b) => a.s - b.s || b.e - a.e)
  let cluster: { key: string; e: number; i: number }[] = [], ends: number[] = [], clusterEnd = -1
  const close = () => { const n = Math.max(1, ends.length); cluster.forEach(c => out.set(c.key, { i: c.i, n })); cluster = []; ends = [] }
  for (const it of sorted) {
    if (it.s >= clusterEnd) { close(); clusterEnd = -1 }
    let i = ends.findIndex(e => e <= it.s)
    if (i < 0) { i = ends.length; ends.push(it.e) } else ends[i] = it.e
    cluster.push({ key: it.key, e: it.e, i })
    clusterEnd = Math.max(clusterEnd, it.e)
  }
  close()
  return out
}

function MiniMonth({ anchor, onPick }: { anchor: Date; onPick: (d: Date) => void }) {
  const [shown, setShown] = useState(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  useEffect(() => { setShown(new Date(anchor.getFullYear(), anchor.getMonth(), 1)) }, [anchor])
  const start = mondayOf(shown), today = dayString(startOfToday()), sel = dayString(anchor)
  return (
    <div className="xcal-mini">
      <div className="mh"><b>{MONTHS[shown.getMonth()]} {shown.getFullYear()}</b><span className="grow" />
        <button onClick={() => setShown(new Date(shown.getFullYear(), shown.getMonth() - 1, 1))}>‹</button>
        <button onClick={() => setShown(new Date(shown.getFullYear(), shown.getMonth() + 1, 1))}>›</button></div>
      <div className="mg">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="dw">{d}</span>)}
        {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map(d => {
          const k = dayString(d)
          return <button key={k} className={`${d.getMonth() !== shown.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''} ${k === sel ? 'sel' : ''}`} onClick={() => onPick(d)}>{d.getDate()}</button>
        })}
      </div>
    </div>
  )
}

/** What's next today and how full the day is: meetings, Dee's plan and timed to-dos, against the free time left. */
function TodayRail({ tasks, openPeek }: { tasks: Task[]; openPeek: (id: string) => void }) {
  const [evs, setEvs] = useState<CalendarEvent[]>([])
  const [plan, setPlan] = useState<Block[]>([])
  const [now, setNow] = useState(() => new Date())
  const day = dayString(startOfToday())
  useEffect(() => {
    api<CalendarEvent[]>('GET', `/events?from=${day}&to=${day}`).then(setEvs, () => setEvs([]))
    planFor(day)
      .then(r => setPlan((r.proposal?.blocks ?? []).filter(b => b.day === day && b.state !== 'dropped').map(b => ({ ...b, proposal: r.proposal!.id }))), () => setPlan([]))
    const t = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(t)
  }, [day])
  const nowM = now.getHours() * 60 + now.getMinutes()
  type Item = { key: string; title: string; s: number; e: number; kind: 'meet' | 'plan' | 'todo'; color?: string; proposed?: boolean; onClick?: () => void }
  const items: Item[] = [
    ...evs.filter(e => !e['all-day'] && dayString(new Date(e.start)) === day).map(e => { const t = tideLink(e.tide); return { key: 'e' + e.id, title: e.title, s: isoMins(e.start), e: Math.max(isoMins(e.start) + 15, isoMins(e.end)), kind: 'meet' as const, color: e.color, onClick: t ? () => openInTide(t, e.title, 'up next') : undefined } }),
    ...plan.map(b => { const t = blockTide(b); return { key: 'b' + b.id, title: b.title, s: mins(b.start), e: Math.max(mins(b.start) + 15, mins(b.end)), kind: 'plan' as const, proposed: b.state === 'proposed', onClick: t && b.state !== 'proposed' ? () => openInTide(t, b.title, 'up next') : undefined } }),
    ...tasks.filter(t => t.status === 'open' && t.reminder?.slice(0, 10) === day).map(t => ({ key: 't' + t.id, title: t.title, s: isoMins(t.reminder!), e: isoMins(t.reminder!) + Math.max(20, t.estimate_minutes ?? 30), kind: 'todo' as const, onClick: () => openPeek(t.id) }))
  ].sort((a, b) => a.s - b.s)
  const next = items.filter(i => i.e > nowM).slice(0, 4)
  // The rest of the waking day (until 10 PM), split into what's booked and what's free.
  const endDay = 22 * 60, from = Math.min(Math.max(nowM, 8 * 60), endDay)
  const left = (k: Item['kind']) => items.filter(i => i.kind === k).reduce((n, i) => n + Math.max(0, Math.min(i.e, endDay) - Math.max(i.s, from)), 0)
  const meet = left('meet'), planned = left('plan') + left('todo'), free = Math.max(0, endDay - from - meet - planned), total = Math.max(1, meet + planned + free)
  const until = (i: Item) => i.s <= nowM ? `now · until ${clock(i.e)}` : i.s - nowM < 60 ? `in ${i.s - nowM} min` : clock(i.s)
  const h = (m: number) => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`
  return (<>
    <div className="rh">Up next</div>
    {next.length ? next.map((i, n) => (
      <button key={i.key} className={`xnext ${n === 0 ? 'first' : ''} k-${i.kind} ${i.proposed ? 'proposed' : ''}`} style={i.color ? { ['--c' as string]: i.color } : undefined} onClick={i.onClick}>
        <i /><span className="t">{i.title}</span><span className="w">{until(i)}</span>
      </button>
    )) : <div className="muted small">{from >= endDay ? 'That’s the day done.' : `Nothing else today. You’re free until 10 PM.`}</div>}
    {from < endDay && (<>
      <div className="rh">Rest of today<span>{h(free)} free</span></div>
      <div className="xday-bar">
        {meet > 0 && <i className="meet" style={{ flexGrow: meet / total }} title={`Meetings ${h(meet)}`} />}
        {planned > 0 && <i className="plan" style={{ flexGrow: planned / total }} title={`Planned ${h(planned)}`} />}
        <i className="free" style={{ flexGrow: free / total }} title={`Free ${h(free)}`} />
      </div>
      <div className="xday-key"><span><i className="meet" />Meetings {h(meet)}</span><span><i className="plan" />Planned {h(planned)}</span></div>
    </>)}
  </>)
}
const clock = (m: number) => { const h = Math.floor(m / 60) % 24, mm = m % 60; return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }

/** The calendars to show, behind one button: a row of their colours and how many are on. */
function CalendarsButton({ cals, hint, onToggle }: { cals: Cal[]; hint: string; onToggle: (c: Cal, shown: boolean) => void }) {
  const [anchor, open, close] = usePop()
  const on = cals.filter(c => c.shown)
  return (<>
    <button className="xcals-btn" onClick={e => open(e.currentTarget)}>
      <span className="dots">{on.slice(0, 5).map(c => <i key={c.id} style={{ background: c.color }} />)}</span>
      <span>Calendars</span><span className="n">{cals.length ? `${on.length} of ${cals.length}` : 'none'}</span>
    </button>
    {anchor && (
      <Popover anchor={anchor} onClose={close} width={260}>
        <div className="xcals-pop">
          {cals.length ? cals.map(c => (
            <label key={c.id} className="calrow">
              <input type="checkbox" checked={c.shown} onChange={e => onToggle(c, e.target.checked)} />
              <i style={{ background: c.color }} /><span>{c.title}</span><span className="acct">{c.account}</span>
            </label>
          )) : <div className="muted small">{hint}</div>}
          <div className="calrow static"><i className="dee" /><span>Dee’s plan, outlined until you accept</span></div>
        </div>
      </Popover>
    )}
  </>)
}
