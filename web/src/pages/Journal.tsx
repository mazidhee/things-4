import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { addDays, addMonths, dayKey, journalTitle, parseDayKey, sameDay, startOfMonth, startOfWeek } from '../lib/affine/day'
import type { PageDoc } from '../lib/types'
import { IconGlyph } from '../components/IconPicker'
import { PageGlyph } from '../editor/blocks'
import { WeekDatePicker } from '../components/WeekDatePicker'
import { MenuItem, Popover, usePop } from '../components/Popover'
import { Page } from './Page'
import '../styles/affine.css'

// The journal: one page per day, as in AFFiNE's Journals (adapted from AFFiNE, MIT; see
// THIRD_PARTY_NOTICES.md). A week strip on top (AFFiNE's WeekDatePicker), the day's page, and
// beside it a month calendar whose dots mark days with a journal page or other activity, with the
// pages created and edited that day (AFFiNE's journal panel). Today's page is made when you open
// it; other days' pages when you start them. A page set as the journal template is copied in.

type Day = { date: string; page: PageDoc | null }

export function Journal({ date: routeDate }: { date?: string }) {
  const { state, nav, refresh } = useWS()
  const today = dayKey(new Date())
  const date = routeDate && parseDayKey(routeDate) ? routeDate : today
  const [day, setDay] = useState<Day | null>(null)
  const [dates, setDates] = useState<Set<string>>(new Set())
  const [tpl, openTpl, closeTpl] = usePop()

  useEffect(() => {
    let live = true
    setDay(null)
    const load = async () => {
      let r = await api<Day>('GET', `/journal/${date}`)
      // Opening today makes today's page (AFFiNE's ensureJournalByDate).
      if (!r.page && date === today) { const made = await api<PageDoc>('POST', `/journal/${date}`, {}); r = { date, page: made }; refresh() }
      if (live) setDay(r)
    }
    load().catch(() => { if (live) setDay({ date, page: null }) })
    return () => { live = false }
  }, [date]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<{ dates: string[] }>('GET', '/journal').then(r => setDates(new Set(r.dates)), () => {}) }, [state.pages])

  const start = async () => {
    const made = await api<PageDoc>('POST', `/journal/${date}`, {})
    setDay({ date, page: made }); refresh()
  }
  const go = (d: string) => nav(d === today ? 'journal' : 'journal:' + d)
  const template = state.pages.find(p => p.id === state.meta.journalTemplate)
  const setTemplate = async (id: string) => { closeTpl(); await api('PATCH', '/ui/meta', { journalTemplate: id }); refresh() }
  const d = parseDayKey(date)!

  return (
    <div className="xjournal">
      <div className="xjournal-main">
        <div className="xjournal-bar">
          <WeekDatePicker value={date} onChange={go} marked={dates} />
          <button className={`xjournal-today ${date === today ? 'on' : ''}`} onClick={() => go(today)}>Today</button>
          <button className="xjournal-more" title="Journal template" onClick={e => openTpl(e.currentTarget)}>⋯</button>
        </div>
        {day === null ? <div className="loading">Loading…</div>
          : day.page ? <div className="xjournal-page"><Page key={day.page.id} id={day.page.id} /></div>
          : (
            <div className="xjournal-empty">
              <div className="xjournal-empty-date">{journalTitle(d)}</div>
              <p>No journal for this day yet.</p>
              <button className="tbtn primary" onClick={start}>Start this day’s journal</button>
            </div>
          )}
      </div>
      <JournalPanel date={date} marked={dates} onPick={go} />
      {tpl && (
        <Popover anchor={tpl} onClose={closeTpl} width={280}>
          <div className="ph">New journal pages start from</div>
          <MenuItem checked={!template} onClick={() => setTemplate('')}>An empty page</MenuItem>
          {state.pages.filter(p => p.section !== 'journal').slice(0, 40).map(p => (
            <MenuItem key={p.id} checked={template?.id === p.id} onClick={() => setTemplate(p.id)}>{p.icon ? <IconGlyph icon={p.icon} size={15} /> : <PageGlyph />}{p.title || 'Untitled'}</MenuItem>
          ))}
        </Popover>
      )}
    </div>
  )
}

/** AFFiNE's journal panel: a month calendar with dots (journal page, other pages made or
 *  edited that day), and the pages created and edited on the selected day. */
function JournalPanel({ date, marked, onPick }: { date: string; marked: Set<string>; onPick: (d: string) => void }) {
  const { state, nav } = useWS()
  const selected = parseDayKey(date)!
  const [cursor, setCursor] = useState(() => startOfMonth(selected))
  useEffect(() => setCursor(startOfMonth(selected)), [date]) // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useState<'created' | 'updated'>('created')

  const activity = useMemo(() => {
    const out = new Set<string>()
    for (const p of state.pages) {
      if (p.created) out.add(dayKey(new Date(p.created)))
      if (p.modified) out.add(dayKey(new Date(p.modified)))
    }
    return out
  }, [state.pages])
  const lists = useMemo(() => {
    const isJournal = (p: PageDoc) => !!p.props?.journal
    const created = state.pages.filter(p => !isJournal(p) && p.created && sameDay(new Date(p.created), selected))
    const updated = state.pages.filter(p => !isJournal(p) && p.modified && sameDay(new Date(p.modified), selected) && !(p.created && sameDay(new Date(p.created), selected)))
    return { created, updated }
  }, [state.pages, date]) // eslint-disable-line react-hooks/exhaustive-deps

  const first = startOfWeek(cursor)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i))
  const weeks = cells[35].getMonth() === cursor.getMonth() ? 6 : 5
  const list = lists[tab]
  return (
    <aside className="xjpanel">
      <div className="xjcal">
        <div className="xjcal-head">
          <span className="xjcal-month">{cursor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span>
          <button aria-label="Previous month" onClick={() => setCursor(c => addMonths(c, -1))}>‹</button>
          <button aria-label="Next month" onClick={() => setCursor(c => addMonths(c, 1))}>›</button>
        </div>
        <div className="xjcal-grid">
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => <span key={i} className="xjcal-dow">{w}</span>)}
          {cells.slice(0, weeks * 7).map(c => {
            const k = dayKey(c)
            return (
              <button key={k} className="xjcal-day" data-value={k} data-selected={k === date} data-today={sameDay(c, new Date())}
                data-other={c.getMonth() !== cursor.getMonth()} data-has-journal={marked.has(k)} onClick={() => onPick(k)}>
                {c.getDate()}
                {k !== date && (marked.has(k) || activity.has(k)) && (
                  <span className="xjcal-dots">{marked.has(k) && <i className="j" />}{activity.has(k) && <i className="a" />}</span>
                )}
              </button>
            )
          })}
        </div>
      </div>
      <div className="xjpanel-tabs">
        <button className={tab === 'created' ? 'on' : ''} onClick={() => setTab('created')}>Created <b>{lists.created.length}</b></button>
        <button className={tab === 'updated' ? 'on' : ''} onClick={() => setTab('updated')}>Edited <b>{lists.updated.length}</b></button>
      </div>
      <div className="xjpanel-list">
        {list.length === 0 && <div className="xjpanel-none">{tab === 'created' ? 'No pages made this day.' : 'No other pages edited this day.'}</div>}
        {list.map(p => (
          <button key={p.id} className="xjpanel-item" onClick={() => nav('page:' + p.id)}>
            <span className="ic">{p.icon ? <IconGlyph icon={p.icon} size={16} /> : <PageGlyph />}</span><span className="t">{p.title || 'Untitled'}</span>
          </button>
        ))}
      </div>
    </aside>
  )
}
