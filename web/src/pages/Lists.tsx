import { api, nativeAction } from '../lib/api'
import { iconFor } from '../lib/icons'
import { useEffect, useState } from 'react'
import { plain, subscribe } from '../chat/plain'
import { useWS } from '../lib/context'
import { addDays, ago, dayString, daysFromToday, MONTHS, parseDay, relativeDay, startOfToday, WD } from '../lib/dates'
import * as L from '../lib/lists'
import type { Task } from '../lib/types'
import { Face } from '../components/Face'
import { Checkbox, Empty, PriorityMark, TaskList, TaskRow } from '../components/TaskRow'
import { Icon } from '../components/Icon'
import { MenuItem, Popover, usePop } from '../components/Popover'
import { PERSONAS, personaOf, shownTags } from '../lib/agents'
import { EventStrip, visible } from './Home'
import { IconGlyph } from '../components/IconPicker'
import { PageGlyph } from '../editor/blocks'

export function PageHead({ icon, title, sub, children }: { icon: string; title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="page-head">
      {icon && <div className="icon-big">{icon}</div>}
      <h1 className="title" style={icon ? undefined : { marginTop: 40 }}>{title}</h1>
      {sub && <div className="tsub">{sub}</div>}
      {children}
    </div>
  )
}

/** Agents' latest chat replies (Dee's server), live: they belong in Updates beside comments on to-dos. */
interface ChatUpdate { id: string; persona: string; text: string; created: string; asking: boolean }
function useChatUpdates(): ChatUpdate[] {
  const [out, setOut] = useState<ChatUpdate[]>([])
  useEffect(() => {
    let dead = false, timer: number | undefined
    const look = async () => {
      const agents = await plain.agents().catch(() => [])
      const all: ChatUpdate[] = []
      await Promise.all(PERSONAS.map(async (p, i) => {
        const id = i === 0 ? null : agents.find(a => a.name.toLowerCase() === p.toLowerCase())?.id
        if (id === undefined) return
        const st = await plain.state(id).catch(() => null)
        for (const m of (st?.messages ?? []).filter(m => m.role === 'assistant' && m.text?.trim()).slice(-8)) {
          const text = (m.displayText ?? m.text).replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()
          all.push({ id: m.id, persona: p, text: text.length > 240 ? text.slice(0, 237).replace(/\s+\S*$/, '') + '…' : text, created: m.createdAt, asking: !!m.answerChoices || !!m.approval })
        }
      }))
      if (!dead) setOut(all)
    }
    void look()
    const stop = subscribe(e => { if (e.type === 'refresh') { window.clearTimeout(timer); timer = window.setTimeout(() => void look(), 500) } }, () => {})
    const every = window.setInterval(() => void look(), 30_000)
    return () => { dead = true; stop(); window.clearTimeout(timer); window.clearInterval(every) }
  }, [])
  return out
}

type Update = { key: string; created: string; question: boolean; unreadable?: boolean; render: (unread: boolean) => React.ReactNode }

export function Inbox() {
  const { state, justDone, refresh, nav } = useWS()
  const readAt = (state.meta?.inboxRead as string | undefined) ?? ''
  const chats = useChatUpdates()
  const updates: Update[] = [
    ...Object.entries(state.comments)
      .flatMap(([id, cs]) => cs.filter(c => !c['from-user']).map(c => ({ c, task: state.tasks.find(t => t.id === id) })))
      .filter(x => x.task).map(({ c, task }) => ({
        key: c.id, created: c.created, question: c.kind === 'question',
        render: (unread: boolean) => <UpdateItem key={c.id} author={c.author}
          verb={c.kind === 'question' ? (c.answered ? 'asked' : 'asked you on') : c.kind === 'update' ? 'updated' : 'commented on'}
          task={task!} text={c.text} when={c.created} ask={c.kind === 'question' && !c.answered} unread={unread} />
      })),
    // One card per agent: its latest message, with how many came before it (five "School wrote to
    // you" cards in a row said less than one).
    ...PERSONAS.map(p => chats.filter(m => m.persona === p).sort((a, b) => b.created.localeCompare(a.created)))
      .filter(list => list.length).map(([m, ...rest]) => ({ m, newer: rest.filter(r => r.created > readAt).length, more: rest.length, asking: m.asking || rest.some(r => r.asking && r.created > readAt) }))
      .map(({ m, more, newer, asking }) => ({
      key: m.id, created: m.created, question: asking,
      render: (unread: boolean) => (
        <div key={m.id} className={`it ${unread ? 'unread' : ''}`} onClick={() => nav(`agent:${m.persona}` as never)}>
          <Face who={m.persona} size="l" />
          <div className="ib2">
            <div className="l1"><b>{m.persona}</b> {asking ? 'is asking you' : 'wrote to you'}</div>
            <div className={`q ${m.asking ? 'ask' : ''}`}>{m.text}</div>
            <div className="l2">Chat · {ago(m.created)}{more > 0 && ` · ${unread && newer ? `${newer} more new` : `${more} earlier`} message${(unread && newer ? newer : more) === 1 ? '' : 's'}`}</div>
          </div>
        </div>
      )
    }))
  ].sort((a, b) => b.created.localeCompare(a.created)).slice(0, 80)
  const unread = updates.filter(u => u.created > readAt).length
  // As in the prototype: Updates first when something's new, otherwise what you captured.
  const [tab, setTab] = useState<'captured' | 'updates'>(unread ? 'updates' : 'captured')
  const [sub, setSub] = useState<'all' | 'q' | 'u'>('all')
  const captured = visible(L.inbox(state), justDone, state.tasks)
  const questions = updates.filter(u => u.question)
  const shown = sub === 'q' ? questions : sub === 'u' ? updates.filter(u => !u.question) : updates
  const [adding, setAdding] = useState(0)
  return (
    <div className="page nocover">
      <div className="page-head" style={{ paddingTop: 56 }}>
        <h1 className="title">Inbox</h1>
        <div className="views" style={{ margin: '10px 0 4px', borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
          <button className={`vt ${tab === 'captured' ? 'on' : ''}`} onClick={() => setTab('captured')}>📥 Captured {L.inbox(state).length > 0 && <span className="muted" style={{ fontWeight: 400 }}>{L.inbox(state).length}</span>}</button>
          <button className={`vt ${tab === 'updates' ? 'on' : ''}`} onClick={() => setTab('updates')}>🔔 Updates {unread > 0 && <span className="xbadge">{unread}</span>}</button>
        </div>
      </div>
      {tab === 'captured' ? (<>
        <div className="muted" style={{ fontSize: 14, margin: '6px 0 2px' }}>To-dos you captured. Give each a When (⌘S), move it to a project (⇧⌘M), or hand it to an agent.</div>
        {captured.length ? <TaskList tasks={captured} o={{ where: true }} target={{ kind: 'list', list: 'inbox' }} />
          : <><Empty title="Your Inbox is empty" text="New to-dos wait here until you give them a day or a project. Press ⌃Space in any app to capture one."
              action={adding ? undefined : { label: 'Add a to-do', run: () => setAdding(n => n + 1) }} /><TaskList tasks={[]} target={{ kind: 'list', list: 'inbox' }} startAdding={adding} hideAddLine /></>}
      </>) : (<>
        <div className="itabs">
          <button className={`vt ${sub === 'all' ? 'on' : ''}`} onClick={() => setSub('all')}>All</button>
          <button className={`vt ${sub === 'q' ? 'on' : ''}`} onClick={() => setSub('q')}>Questions {questions.length}</button>
          <button className={`vt ${sub === 'u' ? 'on' : ''}`} onClick={() => setSub('u')}>Updates</button>
          <span style={{ flex: 1 }} />
          <button className="vt" onClick={async () => { await api('PATCH', '/ui/meta', { inboxRead: new Date().toISOString() }); refresh() }}>Mark all as read</button>
        </div>
        {shown.length ? shown.map(u => u.render(u.created > readAt))
          : <Empty title={sub === 'q' ? 'No questions waiting' : 'You’re all caught up'}
              text="When an agent comments on a to-do, asks you something or writes to you, it shows up here."
              action={{ label: 'Chat with your agents', run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true })) }} />}
      </>)}
    </div>
  )
}

function UpdateItem({ author, verb, task, text, when, ask, unread }: { author: string; verb: string; task: Task; text: string; when: string; ask: boolean; unread: boolean }) {
  const { state, openPeek } = useWS()
  const where = task.project ? `${iconFor(state, task.project.id, task.project.title, 'project')} ${task.project.title}` : '🔒 Personal'
  return (
    <div className={`it ${unread ? 'unread' : ''}`} onClick={() => openPeek(task.id)}>
      <Face who={author} size="l" />
      <div className="ib2">
        <div className="l1"><b>{author}</b> {verb} <b>{task.title}</b></div>
        <div className={`q ${ask ? 'ask' : ''}`}>{text}</div>
        <div className="l2">{where} · {ago(when)}</div>
      </div>
    </div>
  )
}

const TASK_VIEWS = [['today', 'Today'], ['bydate', 'By date'], ['mine', 'Mine'], ['agents', 'Agents'], ['table', 'Table'], ['done', 'Done']] as const
const MORE_VIEWS = [['someday', 'Someday'], ['people', 'By person'], ['trash', 'Trash']] as const
type TaskView = typeof TASK_VIEWS[number][0] | typeof MORE_VIEWS[number][0]

/** One word for where an agent's to-do is: on it, needs you, queued, done. */
function agentState(s: ReturnType<typeof useWS>['state'], t: Task) {
  if (t.status !== 'open') return { label: 'Done', cls: 'done' }
  if (L.openQuestions(s, t.id).length) return { label: 'Needs you', cls: 'you' }
  if (t.state === 'in-progress') return { label: 'On it', cls: 'on' }
  if (t.state === 'waiting') return { label: 'Waiting', cls: 'wait' }
  return { label: 'Queued', cls: 'q' }
}

/** Tasks, as a database: Today first (yours and your agents'), then views of everything else. */
export function Tasks() {
  const { state, justDone, openPeek, nav } = useWS()
  const [view, setView] = useState<TaskView>('today')
  const [tag, setTag] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: 'when', dir: 1 })
  const [moreAnchor, openMore, closeMore] = usePop()
  const [tagAnchor, openTags, closeTags] = usePop()
  const [adding, setAdding] = useState(0)
  const addOne = { label: 'Add a to-do', run: () => nativeAction('quickEntry') }
  const filter = (ts: Task[]) => (tag ? ts.filter(t => t.tags.includes(tag)) : ts)
  const open = filter(L.todos(state).filter(t => t.status === 'open' && t.type === 'to-do'))
  const persona = (t: Task) => personaOf(t.agent) ?? t.agent ?? ''
  let body: React.ReactNode

  if (view === 'today') {
    const today = filter(visible(L.today(state), justDone, state.tasks))
    const mine = today.filter(t => !t.agent), theirs = today.filter(t => !!t.agent)
    body = (<>
      <div className="xt-h"><span>You</span><span className="gc">{mine.filter(t => t.status === 'open').length}</span></div>
      {mine.length ? <TaskList tasks={mine} o={{ where: true }} target={{ kind: 'list', list: 'today' }} />
        : <><div className="xt-none" data-empty>Nothing for you today{tag ? ` tagged ${tag}` : ''}. Set a to-do’s When to Today, or add one.{' '}
            {!adding && <button className="xlinkb" onClick={() => setAdding(n => n + 1)}>Add a to-do</button>}</div>
          <TaskList tasks={[]} target={{ kind: 'list', list: 'today' }} startAdding={adding} hideAddLine /></>}
      <div className="xt-h"><span>Your agents</span><span className="gc">{theirs.filter(t => t.status === 'open').length}</span></div>
      {theirs.length ? theirs.map(t => <AgentRow key={t.id} t={t} />) : <div className="xt-none">Nothing handed to an agent for today. Set a to-do’s Assignee to hand it over.</div>}
    </>)
  } else if (view === 'bydate') {
    // As in Notion's date grouping: where each to-do sits relative to today, then the undated ones.
    const all = filter(L.todos(state).filter(t => t.status === 'open' && t.type === 'to-do'))
    const when = (t: Task) => {
      if (t.deadline && daysFromToday(t.deadline) < 0) return 'overdue'
      if (t.list === 'today' || t.list === 'evening') return 'today'
      if (t.list === 'inbox') return 'inbox'
      if (t.bucket === 'someday' || t.list === 'someday') return 'someday'
      const d = t['start-date'] ?? t.deadline
      if (!d) return 'anytime'
      const n = daysFromToday(d)
      return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : n <= 7 ? 'week' : 'later'
    }
    const groups = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['later', 'Later'],
      ['anytime', 'Anytime · no date yet'], ['someday', 'Someday'], ['inbox', 'Inbox · not sorted yet']] as const
    body = !all.length ? <Empty title="No open to-dos" text="To-dos you add show here, grouped by when they’re due: overdue, today, this week, later." action={addOne} />
      : groups.map(([k, l]) => {
      const ts = all.filter(t => when(t) === k).sort((a, b) => (a['start-date'] ?? a.deadline ?? '').localeCompare(b['start-date'] ?? b.deadline ?? ''))
      return ts.length ? (
        <div key={k}>
          <div className={`xt-h ${k === 'overdue' ? 'late' : ''}`}><span>{l}</span><span className="gc">{ts.length}</span></div>
          {ts.map(t => <DateRow key={t.id} t={t} showDate={k !== 'today' && k !== 'overdue'} />)}
        </div>
      ) : null
    })
  } else if (view === 'mine') {
    body = <Grouped tasks={open.filter(t => !t.agent && t.bucket !== 'someday')} view="anytime" />
  } else if (view === 'agents') {
    const groups = new Map<string, Task[]>()
    open.filter(t => t.agent).forEach(t => groups.set(persona(t), [...(groups.get(persona(t)) ?? []), t]))
    const order = [...PERSONAS, ...[...groups.keys()].filter(a => !PERSONAS.includes(a))]
    body = groups.size ? order.filter(a => groups.has(a)).map(a => (
      <div key={a}>
        <button className="xt-h agent" onClick={() => nav('agent:' + a)}><Face who={a} size="s" /><span>{a}</span><span className="gc">{groups.get(a)!.length}</span></button>
        {groups.get(a)!.map(t => <AgentRow key={t.id} t={t} />)}
      </div>
    )) : <Empty title="Nothing handed to an agent" text="Open a to-do and set its Assignee to Dee, Work, School or Career; it shows here while they work on it." action={{ label: 'Chat with an agent', run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true })) }} />
  } else if (view === 'table') {
    const val = (t: Task, k: string): string => k === 'title' ? t.title.toLowerCase() : k === 'when' ? (t.list === 'today' || t.list === 'evening' ? '0' : t['start-date'] ?? (t.bucket === 'someday' ? '~' : 'z'))
      : k === 'project' ? (t.project?.title ?? t.area?.title ?? '~').toLowerCase() : k === 'agent' ? persona(t) || '~' : k === 'deadline' ? t.deadline ?? '~'
      : k === 'priority' ? String(5 - (['none', 'low', 'medium', 'high', 'urgent'].indexOf(t.priority ?? 'none'))) : ''
    const rows = [...open].sort((a, b) => val(a, sort.key).localeCompare(val(b, sort.key)) * sort.dir)
    const th = (k: string, l: string) => <th key={k} onClick={() => setSort(s => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : 1 }))}><span className="h">{l}{sort.key === k ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</span></th>
    body = !rows.length ? <Empty title="No open to-dos" text="Every open to-do shows here as a row you can sort by name, date, project or priority." action={addOne} /> : (
      <div className="tbl-wrap">
        <table className="tbl xt-tbl">
          <thead><tr>{th('title', 'Name')}{th('when', 'When')}{th('project', 'Project')}{th('agent', 'Assignee')}{th('deadline', 'Deadline')}{th('priority', 'Priority')}</tr></thead>
          <tbody>{rows.map(t => (
            <tr key={t.id} onClick={() => openPeek(t.id)}>
              <td className="t cell"><span className="tx"><span onClick={e => e.stopPropagation()}><Checkbox task={t} /></span> {t.title}</span></td>
              <td className="cell">{t.list === 'today' ? 'Today' : t.list === 'evening' ? 'This Evening' : t['start-date'] ? relativeDay(t['start-date']) : t.bucket === 'someday' ? 'Someday' : ''}</td>
              <td className="cell">{t.project?.title ?? t.area?.title ?? ''}</td>
              <td className="cell">{t.agent ? <span className="who"><Face who={persona(t)} size="s" /> {persona(t)}</span> : <span className="muted">You</span>}</td>
              <td className="cell">{t.deadline ? <span className="due">{relativeDay(t.deadline)}</span> : ''}</td>
              <td className="cell"><PriorityMark priority={t.priority} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    )
  } else if (view === 'someday') {
    body = <Grouped tasks={filter(visible(L.someday(state), justDone, state.tasks))} view="someday" />
  } else if (view === 'done') {
    const list = filter(L.logbook(state)).slice(0, 300)
    const byDay = new Map<string, Task[]>()
    list.forEach(t => { const k = t['completed-at']?.slice(0, 10) ?? ''; byDay.set(k, [...(byDay.get(k) ?? []), t]) })
    body = list.length ? [...byDay.entries()].map(([d, ts]) => (
      <div key={d}><div className="tg-h sub">{d ? relativeDay(d, true) : 'Earlier'}<span className="gc">{ts.length}</span></div><TaskList tasks={ts} o={{ where: true }} /></div>
    )) : <Empty title="Nothing done yet" text="Completed and canceled to-dos end up here, newest first, like Things’ Logbook." action={{ label: 'See today’s to-dos', run: () => setView('today') }} />
  } else if (view === 'trash') {
    const list = L.trashed(state)
    body = list.length ? <TaskList tasks={list} /> : <Empty title="The Trash is empty" text="To-dos and projects you delete wait here. Open one to put it back." action={{ label: 'See today’s to-dos', run: () => setView('today') }} />
  } else {
    const people = new Map<string, Task[]>()
    open.forEach(t => { for (const who of [t.person, t.state === 'waiting' ? t['waiting-on'] : undefined]) if (who) people.set(who, [...(people.get(who) ?? []), t]) })
    body = people.size ? [...people.entries()].sort((a, b) => b[1].length - a[1].length).map(([who, ts]) => (
      <div key={who}><div className="tg-h">{who}<span className="gc">{ts.length}</span></div><TaskList tasks={ts} o={{ where: true }} /></div>
    )) : <Empty title="No one here yet" text="Open a to-do and set For or Waiting on to a person; they appear here with everything you owe each other." />
  }

  const tags = [...new Set(L.todos(state).filter(t => t.status === 'open').flatMap(t => shownTags(t)))].sort()
  const moreOn = MORE_VIEWS.find(([k]) => k === view)
  const todayCount = L.today(state).filter(t => t.status === 'open').length
  return (
    <div className="page nocover">
      <div className="page-head">
        <h1 className="title" style={{ marginTop: 40 }}>Tasks</h1>
        <div className="tsub">{todayCount} today · {open.length} open · {open.filter(t => t.agent).length} with your agents</div>
      </div>
      <div className="db-head xt-views">
        <div className="views">
          {TASK_VIEWS.map(([k, l]) => <button key={k} className={`vt ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{l}</button>)}
          {moreOn && <button className="vt on">{moreOn[1]}</button>}
          <button className="vt" title="More views" onClick={e => openMore(e.currentTarget)}>⋯</button>
        </div>
        <div className="tools">
          {tags.length > 0 && <button className={`ib ${tag ? 'on' : ''}`} title="Filter by tag" onClick={e => openTags(e.currentTarget)}><Icon name="filter" /></button>}
        </div>
      </div>
      {tag && <div className="muted" style={{ fontSize: 12.5, margin: '0 0 6px' }}>Tagged {tag} · <button className="xlinkb" onClick={() => setTag(null)}>Clear</button></div>}
      {moreAnchor && <Popover anchor={moreAnchor} onClose={closeMore}>{MORE_VIEWS.map(([k, l]) => <MenuItem key={k} checked={view === k} onClick={() => { closeMore(); setView(k) }}>{l}</MenuItem>)}</Popover>}
      {tagAnchor && <Popover anchor={tagAnchor} onClose={closeTags}>
        <div className="ph">Show to-dos tagged</div>
        <MenuItem checked={!tag} onClick={() => { closeTags(); setTag(null) }}>Any tag</MenuItem>
        {tags.map(t => <MenuItem key={t} checked={tag === t} onClick={() => { closeTags(); setTag(t) }}>{t}</MenuItem>)}
      </Popover>}
      {body}
    </div>
  )
}

/** A to-do in the By date view: who it's for (you or an agent's face), its date, and where it lives. */
function DateRow({ t, showDate }: { t: Task; showDate: boolean }) {
  const { openPeek } = useWS()
  const who = personaOf(t.agent) ?? t.agent
  const date = showDate && t['start-date'] ? relativeDay(t['start-date']) : ''
  return (
    <div className="xt-arow" onClick={() => openPeek(t.id)}>
      <span onClick={e => e.stopPropagation()}><Checkbox task={t} /></span>
      <span className="t">{t.title}</span>
      {t.deadline && <span className={`due ${daysFromToday(t.deadline) < 0 ? 'late' : ''}`}>⚑ {relativeDay(t.deadline)}</span>}
      {date && <span className="where">{date}</span>}
      <span className="where">{t.project?.title ?? t.area?.title ?? ''}</span>
      {who ? <span className="xt-who" title={`For ${who}`}><Face who={who} size="s" /></span> : <span className="xt-you" title="For you">You</span>}
    </div>
  )
}

/** An agent's to-do: its face, the title, where it is, and its state in one word. */
function AgentRow({ t }: { t: Task }) {
  const { state, openPeek } = useWS()
  const st = agentState(state, t)
  const who = personaOf(t.agent) ?? t.agent ?? ''
  return (
    <div className={`xt-arow ${t.status !== 'open' ? 'done' : ''}`} onClick={() => openPeek(t.id)}>
      <span onClick={e => e.stopPropagation()}><Checkbox task={t} /></span>
      <Face who={who} size="s" />
      <span className="t">{t.title}</span>
      <span className="where">{t.project?.title ?? t.area?.title ?? ''}</span>
      <span className={`xt-st ${st.cls}`}>{st.label}</span>
    </div>
  )
}

/** Anytime and Someday: loose to-dos first, then each area and project, like Things. */
function Grouped({ tasks, view }: { tasks: Task[]; view: 'anytime' | 'someday' }) {
  const { state, nav } = useWS()
  const loose = tasks.filter(t => !t['project-id'] && !t['area-id'] && t.type === 'to-do')
  const groups: { key: string; title: string; to?: string; tasks: Task[] }[] = []
  for (const a of state.areas) {
    const ts = tasks.filter(t => t['area-id'] === a.id && !t['project-id'])
    if (ts.length) groups.push({ key: a.id, title: a.title, to: 'area:' + a.id, tasks: ts })
  }
  for (const p of state.tasks.filter(t => t.type === 'project')) {
    const ts = tasks.filter(t => t['project-id'] === p.id)
    if (ts.length) groups.push({ key: p.id, title: p.title, to: 'project:' + p.id, tasks: ts })
  }
  if (!tasks.length) return <GroupedEmpty view={view} />
  return (<>
    <TaskList tasks={loose} target={{ kind: 'list', list: view }} />
    {groups.map(g => (
      <div key={g.key}>
        <div className="tg-h"><button onClick={() => g.to && nav(g.to)}>{g.title}</button><span className="gc">{g.tasks.length}</span></div>
        <TaskList tasks={g.tasks} />
      </div>
    ))}
  </>)
}

/** Anytime (Mine) and Someday with nothing in them: what belongs there, and add one in place. */
function GroupedEmpty({ view }: { view: 'anytime' | 'someday' }) {
  const [adding, setAdding] = useState(0)
  return (<>
    {view === 'anytime'
      ? <Empty title="Nothing on your list" text="Your own open to-dos (not handed to an agent) show here, grouped by area and project." action={adding ? undefined : { label: 'Add a to-do', run: () => setAdding(n => n + 1) }} />
      : <Empty title="Someday is empty" text="Park things you might do one day here, so they stay out of Today until you’re ready." action={adding ? undefined : { label: 'Add a Someday to-do', run: () => setAdding(n => n + 1) }} />}
    <TaskList tasks={[]} target={{ kind: 'list', list: view }} startAdding={adding} hideAddLine />
  </>)
}

export function Upcoming() {
  const [dayAdd, setDayAdd] = useState<Record<string, number>>({})
  const { state } = useWS()
  const list = L.upcoming(state)
  const days = Array.from({ length: 7 }, (_, i) => addDays(startOfToday(), i + 1))
  const later = list.filter(t => t['start-date'] && parseDay(t['start-date']) > days[6])
  const [adding, setAdding] = useState(0)
  const nothing = !list.length && !state.events.some(e => new Date(e.start) >= days[0])
  const months = new Map<string, Task[]>()
  later.forEach(t => { const d = parseDay(t['start-date']!); const k = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; months.set(k, [...(months.get(k) ?? []), t]) })
  return (
    <div className="page nocover">
      <PageHead icon="" title="Upcoming" sub="Scheduled to-dos and events, by the day they start." />
      {nothing && <Empty title="Nothing scheduled" text="Give a to-do a start date and it shows here on that day, next to your calendar events." action={adding ? undefined : { label: 'Add one for tomorrow', run: () => setAdding(n => n + 1) }} />}
      {days.map((d, i) => {
        const key = dayString(d)
        const ts = list.filter(t => t['start-date'] === key)
        const evs = state.events.filter(e => dayString(new Date(e.start)) === key)
        // A day with nothing on it is one quiet line; its + opens the add line there.
        const empty = !ts.length && !evs.length && !(dayAdd[key] || (i === 0 && adding))
        return (
          <div key={key} className={empty ? 'up-empty' : undefined}>
            <div className="tg-h"><span className="num">{d.getDate()}</span>{i === 0 ? 'Tomorrow' : WD[d.getDay()]}
              {empty && <><span className="up-none">Nothing planned</span><button className="up-add" title="Add a to-do on this day" onClick={() => setDayAdd(x => ({ ...x, [key]: (x[key] ?? 0) + 1 }))}>+</button></>}
            </div>
            {!empty && <EventStrip events={evs} />}
            {!empty && <TaskList tasks={ts} target={{ kind: 'date', day: key }} addLabel="New" startAdding={dayAdd[key] || (i === 0 ? adding : undefined)} />}
          </div>
        )
      })}
      {[...months.entries()].map(([m, ts]) => (
        <div key={m}><div className="tg-h">{m}<span className="gc">{ts.length}</span></div>{ts.map(t => <TaskRow key={t.id} task={t} o={{ date: true }} />)}</div>
      ))}
    </div>
  )
}

export function TagPage({ tag }: { tag: string }) {
  const { state, nav } = useWS()
  const list = L.todos(state).filter(t => t.status === 'open' && t.tags.includes(tag))
  // Pages share tags with to-dos (page properties, as AFFiNE's tags).
  const pages = state.pages.filter(p => (p.props?.tags ?? []).some(t => t.toLowerCase() === tag.toLowerCase()))
  return (
    <div className="page nocover">
      <PageHead icon="" title={tag} sub={`${list.length} open${pages.length ? ` · ${pages.length} page${pages.length === 1 ? '' : 's'}` : ''}`} />
      {pages.length > 0 && (
        <div className="xtag-pages">
          <div className="ph">Pages</div>
          {pages.map(p => (
            <button key={p.id} className="xjpanel-item" onClick={() => nav('page:' + p.id)}>
              <span className="ic">{p.icon ? <IconGlyph icon={p.icon} size={16} /> : <PageGlyph />}</span><span className="t">{p.title || 'Untitled'}</span>
            </button>
          ))}
          {list.length > 0 && <div className="ph">To-dos</div>}
        </div>
      )}
      {list.length ? <TaskList tasks={list} o={{ where: true }} />
        : !pages.length && <Empty title={`Nothing tagged ${tag}`} text={`Open to-dos and pages tagged ${tag} show here. Add the tag in a to-do’s Tags field, or in a page’s properties.`} action={{ label: 'Go to Tasks', run: () => nav('tasks') }} />}
    </div>
  )
}
