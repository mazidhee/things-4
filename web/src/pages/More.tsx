import { useEffect, useState } from 'react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { ago, dayString, daysFromToday, MONTHS, timeOf, WEEKDAYS } from '../lib/dates'
import * as L from '../lib/lists'
import type { Task } from '../lib/types'
import { Face } from '../components/Face'
import { Icon } from '../components/Icon'
import { PRIORITY_LEVEL, TaskList, TaskRow } from '../components/TaskRow'
import { PageHead } from './Lists'

/** The morning brief, written from what's in Things: what matters today, meetings,
 *  what agents did, what's waiting on you, deadlines and waits. */
export function Brief() {
  const { state, openPeek, nav } = useWS()
  const now = new Date()
  const today = L.today(state)
  const top = [...today].sort((a, b) => {
    const score = (t: Task) => (t.deadline && daysFromToday(t.deadline) <= 0 ? 10 : 0) + (PRIORITY_LEVEL[t.priority ?? 'none'] ?? 0) * 2 + (t.state === 'in-progress' ? 3 : 0)
    return score(b) - score(a)
  }).slice(0, 3)
  const why = (t: Task) => {
    if (t.deadline && daysFromToday(t.deadline) < 0) return `overdue by ${-daysFromToday(t.deadline)} day${daysFromToday(t.deadline) === -1 ? '' : 's'}`
    if (t.deadline && daysFromToday(t.deadline) === 0) return 'due today'
    if (t.state === 'in-progress') return t['left-off'] ? `in progress — left off: ${t['left-off']}` : 'already in progress'
    if (t.priority && t.priority !== 'none') return `${t.priority} priority`
    return L.place(t) || 'on today’s list'
  }
  const meetings = state.events.filter(e => dayString(new Date(e.start)) === state.today && !e['all-day'])
  const since = Date.now() - 24 * 3600_000
  const agentDone = state.tasks.filter(t => t.agent && t.status === 'completed' && t['completed-at'] && new Date(t['completed-at']).getTime() > since)
  const asks = L.waitingOnYou(state)
  const deadlines = L.todos(state).filter(t => t.status === 'open' && t.deadline && daysFromToday(t.deadline) <= 7).sort((a, b) => a.deadline!.localeCompare(b.deadline!))
  const waits = L.todos(state).filter(t => t.status === 'open' && t.state === 'waiting').sort((a, b) => (b['waiting-days'] ?? 0) - (a['waiting-days'] ?? 0))
  const summary = (t: Task) => (state.comments[t.id] ?? []).filter(c => c.kind === 'update').slice(-1)[0]?.text

  return (
    <div className="page nocover">
      <PageHead icon="📰" title="Today’s brief" sub={`${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`} />
      <div className="callout c-gray"><span className="emo">☀️</span><div className="body" style={{ fontSize: 15 }}>
        {today.length} to-do{today.length === 1 ? '' : 's'} today, {meetings.length} meeting{meetings.length === 1 ? '' : 's'}
        {asks.length ? `, and ${asks.length} question${asks.length === 1 ? '' : 's'} from agents waiting on you` : ''}.
        {deadlines.filter(t => daysFromToday(t.deadline!) < 0).length ? ` ${deadlines.filter(t => daysFromToday(t.deadline!) < 0).length} overdue.` : ''}
      </div></div>

      <h3 className="bh">The three that matter</h3>
      {top.length ? <ol className="blist">{top.map(t => <li key={t.id}><button className="tlink" onClick={() => openPeek(t.id)}>{t.title}</button> <span className="muted">— {why(t)}</span></li>)}</ol>
        : <p className="muted">Today is empty. Pick something from Anytime, or enjoy it.</p>}

      {meetings.length > 0 && (<>
        <h3 className="bh">Meetings</h3>
        <ul className="blist">{meetings.map(e => <li key={e.id}><span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>{timeOf(e.start)}–{timeOf(e.end)}</span> {e.title}</li>)}</ul>
      </>)}

      {(agentDone.length > 0 || asks.length > 0) && <h3 className="bh">From your agents</h3>}
      {agentDone.map(t => (
        <div key={t.id} className="cmt" onClick={() => openPeek(t.id)} style={{ cursor: 'pointer' }}>
          <Face who={t.agent!} size="m" /><div className="cb"><div className="cm"><b>{t.agent}</b> finished <b>{t.title}</b><span className="t">{t['completed-at'] && ago(t['completed-at'])}</span></div>
            {summary(t) && <div className="ctext">{summary(t)}</div>}</div>
        </div>
      ))}
      {asks.map(({ task, question }) => (
        <div key={task.id} className="cmt" onClick={() => openPeek(task.id)} style={{ cursor: 'pointer' }}>
          <Face who={question.author} size="m" /><div className="cb"><div className="cm"><b>{question.author}</b> asks about <b>{task.title}</b><span className="qtag">Question</span></div><div className="ctext">{question.text}</div></div>
        </div>
      ))}

      {deadlines.length > 0 && (<>
        <h3 className="bh">Deadlines this week</h3>
        {deadlines.map(t => <TaskRow key={t.id} task={t} o={{ where: true }} />)}
      </>)}

      {waits.length > 0 && (<>
        <h3 className="bh">Waiting on others</h3>
        {waits.slice(0, 6).map(t => <TaskRow key={t.id} task={t} o={{ where: true }} />)}
      </>)}

      <h3 className="bh">Plan</h3>
      <p>Block time for the three above first{meetings.length ? ', around your meetings' : ''}. <button className="tlink" onClick={() => nativeAction('planDay')}>Plan My Day</button> lays it out on your calendar, and <button className="tlink" onClick={() => nav('home')}>Home</button> has the full list.</p>
    </div>
  )
}

export function Scratchpad() {
  const { state, refresh } = useWS()
  const [text, setText] = useState(state.scratchpad)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (!dirty) setText(state.scratchpad) }, [state.scratchpad, dirty])
  useEffect(() => {
    if (!dirty) return
    const t = setTimeout(async () => { await api('POST', '/scratchpad', { text }); setDirty(false); refresh() }, 700)
    return () => clearTimeout(t)
  }, [text, dirty, refresh])
  return (
    <div className="page nocover">
      <PageHead icon="📝" title="Scratchpad" sub={<>
        {L.scratchpadOpenLines(state.scratchpad)} open line{L.scratchpadOpenLines(state.scratchpad) === 1 ? '' : 's'}
        <span style={{ flex: 1 }} />
        <button className="tbtn pri" onClick={async () => { if (dirty) { await api('POST', '/scratchpad', { text }); setDirty(false) } nativeAction('turnIntoTasks') }}>
          <Icon name="check" size={14} /> Turn into Tasks</button></>} />
      <textarea className="scratch" spellCheck={false} value={text} placeholder={'Dump everything on your mind, one thing per line.\nIndent steps under a line. A heading or “Metabase:” puts the lines below into that project.\nWrite “waiting on Sam”, “ask Feyikemi”, “by Friday”, “!!” or “30m”, then Turn into Tasks.'}
        onChange={e => { setText(e.target.value); setDirty(true) }} />
    </div>
  )
}

const STAGES = [['raw', 'Raw', 'gray'], ['researching', 'Researching', 'yellow'], ['ready', 'Ready', 'green']] as const

export function Ideas() {
  const { state, openPeek, refresh } = useWS()
  const ideas = L.ideas(state)
  const pitch = (t: Task) => t.notes.split('\n').find(l => l.trim() && !l.startsWith('#'))?.trim()
  return (
    <div className="page nocover">
      <PageHead icon="💡" title="Ideas" sub="Projects you haven’t committed to yet, with their notes and research." />
      <div className="board">
        {STAGES.map(([k, l, c]) => (
          <div className="col" key={k}>
            <div className="col-h"><span className={`pill status c-${c}`}>{l}</span><span className="muted">{ideas.filter(i => (i.stage ?? 'raw') === k).length}</span></div>
            {ideas.filter(i => (i.stage ?? 'raw') === k).map(i => (
              <div className="card" key={i.id} onClick={() => openPeek(i.id)}>
                <div className="ct">💡 {i.title}</div>
                {pitch(i) && <div className="muted" style={{ fontSize: 12.5, marginTop: 4, lineHeight: 1.4 }}>{pitch(i)!.slice(0, 120)}</div>}
                <div className="cp" style={{ marginTop: 8 }}>
                  <button className="xlinkb" onClick={async e => { e.stopPropagation(); await api('POST', `/ideas/${i.id}/start`, {}); refresh() }}>Start now</button>
                  <button className="xlinkb" onClick={async e => { e.stopPropagation(); await api('POST', `/ideas/${i.id}/start`, { someday: true }); refresh() }}>Someday</button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Agent({ name }: { name: string }) {
  const { state } = useWS()
  const mine = state.tasks.filter(t => t.agent === name && (t.type === 'to-do' || t.type === 'project'))
  const qs = (t: Task) => L.openQuestions(state, t.id).length > 0
  const groups: [string, Task[]][] = [
    ['Waiting on your answer', mine.filter(t => t.status === 'open' && qs(t))],
    ['In progress', mine.filter(t => t.status === 'open' && !qs(t) && (t.state === 'in-progress' || t.state === 'waiting'))],
    ['Up next', mine.filter(t => t.status === 'open' && !qs(t) && t.state !== 'in-progress' && t.state !== 'waiting')
      .sort((a, b) => (PRIORITY_LEVEL[b.priority ?? 'none'] ?? 0) - (PRIORITY_LEVEL[a.priority ?? 'none'] ?? 0))],
    ['Done this week', mine.filter(t => t.status === 'completed' && t['completed-at'] && Date.now() - new Date(t['completed-at']).getTime() < 7 * 864e5)]
  ]
  const prompt = `Check Things for the work I've handed you (${name}). Use the Things 4 MCP tool my_tasks, read each task's notes, comments and its project's brief, then start on the highest priority one.`
  return (
    <div className="page nocover">
      <div className="page-head">
        <div style={{ marginTop: 72 }}><Face who={name} size="xl" /></div>
        <h1 className="title" style={{ marginTop: 14 }}>{name}</h1>
        <div className="callout c-gray" style={{ margin: '16px 0 8px' }}><span className="emo">🔌</span><div className="body" style={{ fontSize: 14 }}>
          Connected through the Things 4 MCP server. Tell it “check Things” and it picks up what’s assigned here, asks in comments, and posts a summary when it’s done.{' '}
          <button className="tlink" onClick={() => navigator.clipboard?.writeText(prompt)}>Copy prompt</button></div></div>
      </div>
      {groups.map(([g, ts]) => ts.length ? (
        <div key={g}><div className="tg-h">{g}<span className="gc">{ts.length}</span></div><TaskList tasks={ts} o={{ where: true }} /></div>
      ) : null)}
      {!mine.length && <p className="muted">Nothing assigned yet. Open any to-do and set its Agent to {name}.</p>}
    </div>
  )
}
