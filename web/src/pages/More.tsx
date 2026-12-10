import { useEffect, useState } from 'react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { daysFromToday, minutesText, relativeDay, timeOf } from '../lib/dates'
import { agentNews, todaysEvents, top3 } from '../lib/brief'
import { CodeSessions } from '../components/CodeSessions'
import { Markdown } from '../components/Markdown'
import type { CalendarEvent } from '../lib/types'
import * as L from '../lib/lists'
import type { Task } from '../lib/types'
import { Face } from '../components/Face'
import { Icon } from '../components/Icon'
import { Empty, PRIORITY_LEVEL, TaskList } from '../components/TaskRow'
import { PageHead } from './Lists'
import { isEngine, PERSONA_ROLE, PERSONAS, personaOf } from '../lib/agents'
import { ChatFrame, useChatContext } from '../components/Chat'

/** The morning brief, as in the prototype. If Plain wrote one today it leads; the rest is
 *  written from to-dos, calendar and agent activity, and updates as things change. */
/** The Brief page, as in the prototype: big newspaper icon, date line, "Good evening. Here’s your day." */
export function Brief() {
  const { state } = useWS()
  const now = new Date(), h = now.getHours()
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const written = state.brief
  const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return (
    <div className="page nocover">
      <div className="page-head" style={{ paddingTop: 56 }}>
        <div className="icon-big" style={{ marginTop: 0 }}>📰</div>
        <div className="muted" style={{ fontSize: 14, fontWeight: 500, marginTop: 8 }}>
          {WD[now.getDay()]} {now.getDate()} {MO[now.getMonth()]} · {written ? `written by ${personaOf(written.source) || 'Dee'} at ${timeOf(written.written)}` : 'written for you at 07:30'}
        </div>
        <h1 className="title">{greet}. Here’s your day.</h1>
      </div>
      <BriefBody full />
    </div>
  )
}

export function BriefBody({ full = false }: { full?: boolean }) {
  const { state, openPeek, nav, refresh } = useWS()
  const top = top3(state)
  const news = agentNews(state)
  const meetings = todaysEvents(state)
  const asks = L.waitingOnYou(state)
  const today = L.today(state)
  const est = today.reduce((a, t) => a + (t.estimate_minutes ?? 0), 0)
  const dl = L.todos(state).filter(t => t.status === 'open' && t.deadline && daysFromToday(t.deadline) <= 7).sort((a, b) => a.deadline!.localeCompare(b.deadline!))
  const waits = L.todos(state).filter(t => t.status === 'open' && t.state === 'waiting').sort((a, b) => (b['waiting-days'] ?? 0) - (a['waiting-days'] ?? 0))
  const plan = briefPlan(top.map(x => x.t), today, meetings)
  const written = state.brief
  // A meeting with someone you owe things to gets a prep note.
  const prep = (title: string) => {
    const who = [...new Set(L.todos(state).filter(t => t.status === 'open' && t.person).map(t => t.person!))].find(p => title.includes(p))
    if (!who) return null
    const n = L.todos(state).filter(t => t.status === 'open' && t.person === who).length
    return <span className="muted"> · prep: {n} open for {who}</span>
  }
  const H = (e: string, t: string) => <div className="blk t-h2"><div className="body h2" style={{ fontSize: '1.3em' }}>{e} {t}</div></div>
  const Li = ({ children }: { children: React.ReactNode }) => <div className="blk t-ul"><div className="mark"><span className="bul" /></div><div className="body">{children}</div></div>
  const Lnk = ({ t }: { t: Task }) => <button className="xbl2" onClick={() => openPeek(t.id)}>{t.title}</button>

  return (
      <div className="blocks">
        {written && <div className="blk"><div className="body"><Markdown text={written.markdown} /></div></div>}
        <div className="blk"><div className={`callout ${full ? 'c-blue' : 'c-gray'}`} style={{ width: '100%' }}><span className="emo">☀️</span><div className="body" style={{ fontSize: 15 }}>
          {today.length} to-do{today.length === 1 ? '' : 's'} today{est ? ` (about ${minutesText(est)})` : ''} and {meetings.length} meeting{meetings.length === 1 ? '' : 's'}.{' '}
          {news.length ? `Your agents did ${news.length} thing${news.length === 1 ? '' : 's'} since yesterday` : 'Your agents were quiet overnight'}
          {asks.length ? `, and ${asks.length} question${asks.length === 1 ? ' is' : 's are'} waiting on you` : ''}.{' '}
          {dl.some(t => daysFromToday(t.deadline!) < 0) && <b>Something is overdue.</b>}
        </div></div></div>

        {H('🎯', 'The 3 things that matter most')}
        {top.length ? top.map((x, i) => (
          <div key={x.t.id} className="blk t-todo"><div className="mark"><span className={`tcb ${x.t.status === 'completed' ? 'on' : ''}`} style={{ marginTop: 5 }} onClick={async () => { await api('POST', `/tasks/${x.t.id}/${x.t.status === 'open' ? 'complete' : 'reopen'}`); refresh() }} /></div>
            <div className="body"><b>{i + 1}.</b> <Lnk t={x.t} /> {x.why && <span className="muted">— {x.why}</span>}</div></div>
        )) : <Li>Nothing urgent. Pick something you’ve been putting off.</Li>}

        {full && (<>
          {H('🗓', 'Meetings')}
          {meetings.length ? meetings.map(e => (
            <Li key={e.id}><span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>{e['all-day'] ? 'All day' : `${timeOf(e.start)}–${timeOf(e.end)}`}</span>{'  '}{e.title}{prep(e.title)}</Li>
          )) : <Li>No meetings. A good day for deep work.</Li>}
        </>)}
        {(full || news.length > 0) && H('🤖', 'What your agents did since yesterday')}
        {news.length ? news.map(n => (
          <div key={n.task.id + n.at} className="blk"><div className="xbnews"><Face who={n.agent} size="m" /><div>
            <b>{n.agent}</b> {n.verb} <Lnk t={n.task} />
            {n.text && <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>{n.text.length > 180 ? n.text.slice(0, 177) + '…' : n.text}</div>}
          </div></div></div>
        )) : full ? <Li>Nothing new from your agents.</Li> : null}

        {full && asks.length > 0 && (<>
          {H('❓', `Waiting on you (${asks.length})`)}
          {asks.map(({ task, question }) => (
            <Li key={task.id}><Face who={question.author} /> <b>{question.author}</b> on <Lnk t={task} />: <span className="muted">“{question.text.length > 120 ? question.text.slice(0, 117) + '…' : question.text}”</span></Li>
          ))}
        </>)}
        {(full || dl.length > 0) && H('⚑', 'Overdue and due this week')}
        {dl.length ? dl.map(t => {
          const n = daysFromToday(t.deadline!)
          return <Li key={t.id}><span className={n < 0 ? 'due late' : n <= 1 ? 't-orange' : 'muted'} style={{ display: 'inline-block', minWidth: 92 }}>{n < 0 ? `${-n}d overdue` : relativeDay(t.deadline!)}</span><Lnk t={t} />{t.agent && <> <Face who={t.agent} /></>}</Li>
        }) : full ? <Li>Nothing due this week.</Li> : null}

        {waits.length > 0 && (<>
          {H('⏳', 'Waiting on other people')}
          {waits.map(t => <Li key={t.id}><Lnk t={t} /> <span className="muted">— {t['waiting-on'] || 'someone'}, {t['waiting-days'] ?? 0} day{(t['waiting-days'] ?? 0) === 1 ? '' : 's'}</span></Li>)}
        </>)}

        {full && (<>
          {H('🧭', 'A suggested plan')}
          <div className="tline" style={{ marginTop: 8 }}>
            {plan.map((slot, i) => (
              <div key={i} className={`slot ${slot.k === 'lunch' ? 'free' : slot.k}`} onClick={() => slot.id && openPeek(slot.id)} style={slot.id ? { cursor: 'pointer' } : undefined}>
                <span className="h">{hm(slot.h)}</span>{slot.l} <span className="muted">· {minutesText(slot.d)}</span>
              </div>
            ))}
          </div>
          <div className="tbtns" style={{ marginTop: 12 }}>
            <button className="tbtn pri" onClick={() => nativeAction('planDay')}><Icon name="sun" size={14} /> Adjust in Plan My Day</button>
            <button className="tbtn" onClick={() => nav('home')}>Go to Home</button>
          </div>
        </>)}
        <div className="blk" style={{ marginTop: 14 }}><div className="body muted" style={{ fontSize: 13 }}>
          {written ? `Written by ${personaOf(written.source) || 'Dee'} at ${timeOf(written.written)}; the rest comes from your to-dos, calendar and agents.` : 'Written from your to-dos, calendar and agent activity. It updates as things change.'}
        </div></div>
      </div>
  )
}

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** Lays the top three, then the rest of Today, into the gaps between meetings from 9:00. */
function briefPlan(top: Task[], today: Task[], meetings: CalendarEvent[]) {
  const mins = (iso: string) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes() }
  const evs = meetings.filter(e => !e['all-day']).map(e => ({ s: mins(e.start), e: mins(e.end), t: e.title }))
  const todo = [...top, ...today.filter(t => t.status === 'open' && t.list !== 'evening' && !top.some(x => x.id === t.id))].slice(0, 6)
  const slots: { h: number; l: string; k: string; d: number; id?: string }[] = []
  let cur = Math.max(9 * 60, new Date().getHours() < 9 ? 0 : 9 * 60), i = 0
  while (cur < 18 * 60 && i < todo.length) {
    const m = todo[i].estimate_minutes || 30
    const clash = evs.find(e => e.s < cur + m && e.e > cur)
    if (clash) { slots.push({ h: clash.s, l: clash.t, k: 'ev', d: clash.e - clash.s }); cur = Math.max(cur, clash.e); evs.splice(evs.indexOf(clash), 1); continue }
    slots.push({ h: cur, l: todo[i].title, k: 'tk', d: m, id: todo[i].id }); cur += m; i++
    if (cur >= 12 * 60 + 30 && cur < 13 * 60 + 30 && !slots.some(s => s.k === 'lunch')) { slots.push({ h: cur, l: 'Lunch', k: 'lunch', d: 45 }); cur += 45 }
  }
  evs.forEach(e => slots.push({ h: e.s, l: e.t, k: 'ev', d: e.e - e.s }))
  return slots.sort((a, b) => a.h - b.h)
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
      <PageHead icon="" title="Scratchpad" sub={<>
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
      <PageHead icon="" title="Ideas" sub="Projects you haven’t committed to yet, with their notes and research." />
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
  const persona = PERSONAS.includes(name)
  const [tab, setTab] = useState<'chat' | 'overview' | 'sessions'>(persona ? 'chat' : 'overview')
  const context = useChatContext()
  // Work's page gathers everything its project sessions are doing.
  const mine = state.tasks.filter(t => (t.agent === name || (name === 'Work' && personaOf(t.agent) === 'Work')) && (t.type === 'to-do' || t.type === 'project'))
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
        {PERSONA_ROLE[name] && <div className="muted" style={{ fontSize: 16 }}>{PERSONA_ROLE[name]}</div>}
        {isEngine(name) && <div className="muted" style={{ fontSize: 16 }}>A project session: it works inside a project’s repo. Talk to it through Work.</div>}
        {!persona && <div className="callout c-gray" style={{ margin: '16px 0 8px' }}><span className="emo">🔌</span><div className="body" style={{ fontSize: 14 }}>
          Connected through the Things 4 MCP server. Tell it “check Things” and it picks up what’s assigned here, asks in comments, and posts a summary when it’s done.{' '}
          <button className="tlink" onClick={() => navigator.clipboard?.writeText(prompt)}>Copy prompt</button></div></div>}
      </div>
      {persona && (
        <div className="views" style={{ margin: '4px 0 8px', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
          <button className={`vt ${tab === 'chat' ? 'on' : ''}`} onClick={() => setTab('chat')}>💬 Chat</button>
          <button className={`vt ${tab === 'overview' ? 'on' : ''}`} onClick={() => setTab('overview')}>Overview</button>
          {name === 'Work' && <button className={`vt ${tab === 'sessions' ? 'on' : ''}`} onClick={() => setTab('sessions')}>Sessions</button>}
        </div>
      )}
      {persona && tab === 'chat' && <div className="xc-tab-frame"><ChatFrame agent={name} context={context} /></div>}
      {tab === 'overview' && groups.map(([g, ts]) => ts.length ? (
        <div key={g}><div className="tg-h">{g}<span className="gc">{ts.length}</span></div><TaskList tasks={ts} o={{ where: true }} /></div>
      ) : null)}
      {tab === 'sessions' && <CodeSessions title="Claude Code sessions" />}
      {name === 'Claude Code' && tab === 'overview' && <CodeSessions title="Claude Code sessions" />}
      {tab === 'overview' && !mine.length && <Empty title={`Nothing assigned to ${name} yet`} text={`Open any to-do and set its Assignee to ${name}; it shows here as ${name} works through it.`}
        action={persona ? { label: `Chat with ${name}`, run: () => setTab('chat') } : undefined} />}
    </div>
  )
}
