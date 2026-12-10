import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { MONTHS, timeOf, WEEKDAYS } from '../lib/dates'
import { personaOf } from '../lib/agents'
import { Face } from '../components/Face'
import { Markdown } from '../components/Markdown'

// Home › Briefs: the daily letter, Friday's weekly brief and the monthly brief on the 1st, written
// by your agents (design v4, screens 2–3): a paragraph, the numbers against last time, where the
// time went, each agent's honest feedback, and a box for what matters most next.

type Kind = 'daily' | 'weekly' | 'monthly'
interface Brief {
  kind: Kind; period: string; markdown: string | null; source?: string; written?: string
  stats?: { value: string | number; label: string; change?: string }[]
  sections?: { name: string; minutes: number }[]
  feedback?: { agent: string; text: string }[]
  next?: string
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

export function Briefs() {
  const { refresh } = useWS()
  const [kind, setKind] = useState<Kind>('weekly')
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
  }, [kind, period])

  const at = periods.findIndex(p => p.period === period)
  const h = brief ? heading(kind, brief.period) : null
  const writers = [...new Set([...(brief?.feedback ?? []).map(f => personaOf(f.agent) ?? f.agent), personaOf(brief?.source) ?? 'Dee'])]
  const maxMin = Math.max(1, ...(brief?.sections ?? []).map(s => s.minutes))
  const saveNext = async (v: string) => {
    if (!brief?.markdown || v === (brief.next ?? '')) return
    setBrief(await api<Brief>('PUT', '/brief', { ...brief, next: v }))
    refresh()
  }
  const ask = () => window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: 'Dee', text: kind === 'weekly' ? 'Write my weekly brief for this week.' : kind === 'monthly' ? 'Write my monthly brief for this month.' : 'Write my letter for today.' } }))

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
            <button className="xs-btn" onClick={ask}>Ask Dee to write it now</button>
          </div>
        ) : (<>
          <div className="date">{h?.date}</div>
          <h1>{h?.title}</h1>
          <div className="sig">
            <span className="stack">{writers.slice(0, 4).map(w => <Face key={w} who={w} size="s" />)}</span>
            {kind === 'daily' ? `From ${writers[writers.length - 1]}` : 'Written by your agents'}{brief.written ? ` · ${timeOf(brief.written)}` : ''}
          </div>
          <div className="xbr-letter"><Markdown text={brief.markdown} /></div>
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
