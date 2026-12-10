import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { dayString, MONTHS, timeOf, WEEKDAYS } from '../lib/dates'
import { behind, briefStatus, refreshBrief, type BriefBasis, type BriefStatus } from '../lib/deeBrief'
import { personaOf } from '../lib/agents'
import { Face } from '../components/Face'
import { Markdown } from '../components/Markdown'

// Home › Briefs: the daily letter, Friday's weekly brief and the monthly brief on the 1st, written
// by your agents (design v4, screens 2–3): a paragraph, the numbers against last time, where the
// time went, each agent's honest feedback, and a box for what matters most next. Today's daily brief
// says when it was written, why, up to when it read your agent chats and what has happened since,
// and refreshes itself when Dee rewrites it (or when you press Refresh).

type Kind = 'daily' | 'weekly' | 'monthly'
interface Brief {
  kind: Kind; period: string; markdown: string | null; source?: string; written?: string
  stats?: { value: string | number; label: string; change?: string }[]
  sections?: { name: string; minutes: number }[]
  feedback?: { agent: string; text: string }[]
  next?: string
  full?: string
  waiting?: { from?: string; what?: string; source?: string }[]
  coming?: { when?: string; what?: string }[]
  handled?: { what?: string; where?: string }[]
  basis?: BriefBasis
  note?: string
  madeAt?: string
}

/** Why the brief was (re)written, in a few words. */
function why(reason?: string) {
  if (!reason) return null
  if (reason === 'morning') return 'the morning brief'
  if (reason === 'opened') return 'written when you opened Today'
  return reason.replace(/^you /, 'after you ')
}

const shortDay = (iso: string) => {
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso)
  return `${WEEKDAYS[d.getDay()].slice(0, 3)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`
}

/**
 * How current today's brief is: written when and why, what it read, what's happened since, and Refresh.
 * Asks Dee every minute (every few seconds while it is rewriting).
 */
function Freshness({ day, brief, onWritten }: { day: string; brief: Brief | null; onWritten: () => void }) {
  const [st, setSt] = useState<BriefStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const check = useCallback(() => briefStatus(day).then(s => { setSt(s); setFailed(false); return s }, () => { setFailed(true); return null }), [day])
  useEffect(() => {
    let alive = true
    let timer = 0
    const loop = async () => {
      const s = await check()
      if (!alive) return
      timer = window.setTimeout(loop, s?.status === 'writing' ? 5_000 : 60_000)
    }
    void loop()
    return () => { alive = false; clearTimeout(timer) }
  }, [check])
  // A new brief arrived in the store: ask again what it is behind on.
  const shown = brief?.written ?? ''
  useEffect(() => { if (shown) void check() }, [shown, check])
  // Dee finished a rewrite: show the new one.
  const madeAt = st?.madeAt
  useEffect(() => { if (madeAt && brief?.madeAt && madeAt !== brief.madeAt) onWritten() }, [madeAt, brief?.madeAt, onWritten])
  const refresh = async () => {
    try { setSt(await refreshBrief(day)) } catch { setFailed(true) }
    window.setTimeout(() => void check(), 3_000)
  }
  const writing = st?.status === 'writing'
  const basis = st?.basis ?? brief?.basis
  const made = brief?.madeAt ?? brief?.written ?? st?.madeAt
  const reason = why(basis?.reason)
  const since = behind(st?.pending)
  const others = (basis?.read ?? []).filter(r => !/agent chats/i.test(r))
  return (
    <div className={`xbr-fresh ${writing ? 'writing' : since ? 'behind' : ''}`}>
      <div className="row">
        <span className="dot" />
        <span className="what">
          {writing ? `Dee is rewriting it now${st?.reason ? ` (${why(st.reason)})` : ''}…`
            : made ? `Updated ${timeOf(made)}${reason ? ` · ${reason}` : ''}` : 'Not written yet today'}
        </span>
        <span className="grow" />
        <button className="xs-btn" disabled={writing} onClick={() => void refresh()}>{writing ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {basis?.evidenceUntil && !writing && <div className="sub">Read your agent chats up to {timeOf(basis.evidenceUntil)}{others.length ? `, and ${others.join(', ')}` : ''}.</div>}
      {!basis?.evidenceUntil && made && !writing && <div className="sub">Written before Dee read your agent chats for it, so it may miss what you sorted out there. Refresh to bring it up to date.</div>}
      {since && !writing && <div className="sub since">{since}</div>}
      {failed && <div className="sub">Couldn’t reach Dee to check for anything newer.</div>}
      {st?.status === 'unavailable' && !failed && <div className="sub">Dee can’t write briefs right now (no model or the Mac engine is off).</div>}
    </div>
  )
}

function heading(kind: Kind, period: string) {
  if (kind === 'daily') {
    const d = new Date(period + 'T12:00:00')
    return { date: `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`, title: 'Your day' }
  }
  if (kind === 'weekly') return { date: `Week ${Number(period.split('-W')[1])} · ${period.slice(0, 4)}`, title: 'Your week' }
  const [y, m] = period.split('-').map(Number)
  return { date: `${MONTHS[m - 1]} ${y}`, title: 'Your month' }
}

const hours = (min: number) => (min >= 60 ? `${Math.round((min / 60) * 10) / 10}h` : `${min}m`)

/** The rest of a daily brief: who's waiting, what was already handled, what's coming, the full text. */
function DailyParts({ brief }: { brief: Brief }) {
  const waiting = (brief.waiting ?? []).filter(w => w.what)
  const handled = (brief.handled ?? []).filter(h => h.what)
  const coming = (brief.coming ?? []).filter(c => c.what)
  return (<>
    {waiting.length > 0 && (<>
      <h3>Waiting on you</h3>
      <ul className="xbr-list">
        {waiting.map((w, i) => <li key={i}>{w.from && <b>{w.from}</b>}{w.from ? ': ' : ''}{w.what}{w.source && <span className="src"> · {w.source}</span>}</li>)}
      </ul>
    </>)}
    {handled.length > 0 && (<>
      <h3>Already handled</h3>
      <ul className="xbr-list done">
        {handled.map((h, i) => <li key={i}>{h.what}{h.where && <span className="src"> · {h.where}</span>}</li>)}
      </ul>
    </>)}
    {coming.length > 0 && (<>
      <h3>Coming up</h3>
      <ul className="xbr-list">
        {coming.map((c, i) => <li key={i}>{c.when && <b>{/^\d{4}-\d{2}-\d{2}$/.test(c.when) ? shortDay(c.when) : c.when}</b>}{c.when ? ': ' : ''}{c.what}</li>)}
      </ul>
    </>)}
    {brief.full?.trim() && brief.full.trim() !== brief.markdown?.trim() && (
      <details className="xbr-full"><summary>The full brief</summary><Markdown text={brief.full} /></details>
    )}
    {brief.note && <p className="xbr-note">{brief.note}</p>}
  </>)
}

export function Briefs() {
  const { refresh, state } = useWS()
  const [kind, setKind] = useState<Kind>('daily')
  const [reload, setReload] = useState(0)
  const today = dayString(new Date())
  // Today's daily brief changes under us (Dee rewrites it): follow the store's stamp for it.
  const stamp = state.brief?.written ?? ''
  const [periods, setPeriods] = useState<{ period: string; written: string }[]>([])
  const [period, setPeriod] = useState<string | null>(null)
  const [brief, setBrief] = useState<Brief | null>(null)
  useEffect(() => {
    let alive = true
    api<{ period: string; written: string }[]>('GET', `/briefs?kind=${kind}`).then(list => {
      if (!alive) return
      setPeriods(list); setPeriod(list[0]?.period ?? null)
    }, () => {})
    return () => { alive = false }
  }, [kind])
  useEffect(() => {
    let alive = true
    api<Brief>('GET', `/brief?kind=${kind}${period ? `&period=${encodeURIComponent(period)}` : ''}`).then(b => { if (alive) setBrief(b) }, () => {})
    return () => { alive = false }
  }, [kind, period, stamp, reload])
  const written = useCallback(() => { setReload(n => n + 1); refresh() }, [refresh])
  const isToday = kind === 'daily' && (period ?? today) === today

  const at = periods.findIndex(p => p.period === period)
  const h = brief ? heading(kind, brief.period) : null
  const writers = [...new Set([...(brief?.feedback ?? []).map(f => personaOf(f.agent) ?? f.agent), personaOf(brief?.source) ?? 'Dee'])]
  const maxMin = Math.max(1, ...(brief?.sections ?? []).map(s => s.minutes))
  const saveNext = async (v: string) => {
    if (!brief?.markdown || v === (brief.next ?? '')) return
    setBrief(await api<Brief>('PUT', '/brief', { ...brief, next: v }))
    refresh()
  }
  const ask = () => {
    if (isToday) { void refreshBrief(today).then(() => setReload(n => n + 1), () => {}); return }
    window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: 'Dee', text: kind === 'weekly' ? 'Write my weekly brief for this week.' : kind === 'monthly' ? 'Write my monthly brief for this month.' : 'Write my letter for today.' } }))
  }

  return (
    <div className="page nocover xbr">
      <div className="xbr-col">
        <div className="xbr-tabs">
          {(['daily', 'weekly', 'monthly'] as const).map(k => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'daily' ? 'Daily' : k === 'weekly' ? 'Weekly' : 'Monthly'}</button>)}
          <span className="grow" />
          {periods.length > 1 && <>
            <button className="nav" title="Earlier" disabled={at >= periods.length - 1} onClick={() => setPeriod(periods[at + 1].period)}>‹</button>
            <button className="nav" title="Later" disabled={at <= 0} onClick={() => setPeriod(periods[at - 1].period)}>›</button>
          </>}
        </div>
        {!brief ? null : !brief.markdown ? (
          <div className="xbr-empty">
            <div className="date">{h?.date}</div>
            <h1>{h?.title}</h1>
            <p>{kind === 'weekly' ? 'Your agents write this on Friday afternoon.' : kind === 'monthly' ? 'Your agents write this on the 1st of each month.' : 'Dee writes this each morning.'}</p>
            <button className="xs-btn" onClick={ask}>{isToday ? 'Write it now' : 'Ask Dee to write it now'}</button>
            {isToday && <Freshness day={today} brief={null} onWritten={written} />}
          </div>
        ) : (<>
          <div className="date">{h?.date}</div>
          <h1>{h?.title}</h1>
          <div className="sig">
            <span className="stack">{writers.slice(0, 4).map(w => <Face key={w} who={w} size="s" />)}</span>
            {kind === 'daily' ? `From ${writers[writers.length - 1]}` : 'Written by your agents'}{brief.written ? ` · ${isToday || kind !== 'daily' ? '' : shortDay(brief.written) + ' '}${timeOf(brief.written)}` : ''}
          </div>
          {isToday && <Freshness day={today} brief={brief} onWritten={written} />}
          <div className="xbr-letter"><Markdown text={brief.markdown} /></div>
          {kind === 'daily' && <DailyParts brief={brief} />}
          {brief.stats && brief.stats.length > 0 && (
            <div className="xbr-stats">
              {brief.stats.map((s, i) => {
                const down = /^[−-]/.test(s.change ?? '')
                return (
                  <div key={i} className="st">
                    <b>{s.value}</b><span>{s.label}</span>
                    {s.change && <em className={down ? 'dn' : 'up'}>{s.change}</em>}
                  </div>
                )
              })}
            </div>
          )}
          {brief.sections && brief.sections.length > 0 && (<>
            <h3>Where the time went</h3>
            <div className="xbr-bars">
              {brief.sections.map((s, i) => (
                <div key={i} className="bar"><span className="n">{s.name}</span><span className="t"><i style={{ width: `${(s.minutes / maxMin) * 100}%` }} /></span><span className="v">{hours(s.minutes)}</span></div>
              ))}
            </div>
          </>)}
          {brief.feedback && brief.feedback.length > 0 && (<>
            <h3>How you did</h3>
            {brief.feedback.map((f, i) => (
              <div key={i} className="xbr-fb"><Face who={personaOf(f.agent) ?? f.agent} size="m" /><div><b>{personaOf(f.agent) ?? f.agent}</b><Markdown text={f.text} /></div></div>
            ))}
          </>)}
          {kind !== 'daily' && (<>
            <h3>{kind === 'weekly' ? 'Next week' : 'Next month'}</h3>
            <textarea className="xbr-next" defaultValue={brief.next ?? ''} key={brief.period}
              placeholder={kind === 'weekly' ? 'What matters most next week? Your words; your agents plan around them.' : 'What matters most next month?'}
              onBlur={e => void saveNext(e.target.value.trim())} />
          </>)}
        </>)}
      </div>
    </div>
  )
}
