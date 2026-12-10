import { useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { shownTags } from '../lib/agents'
import { useWS } from '../lib/context'
import type { Task } from '../lib/types'
import * as A from '../lib/actions'
import { daysFromToday, relativeDay } from '../lib/dates'
import { openQuestions, place, progress } from '../lib/lists'
import { Face } from './Face'
import { Icon } from './Icon'

const TAG_COLORS: Record<string, string> = { red: 'red', orange: 'orange', yellow: 'yellow', green: 'green', teal: 'blue', blue: 'blue', purple: 'purple', pink: 'pink', gray: 'gray', none: 'gray' }

// The prototype's tag colours: a few named ones, then a stable colour from the name.
const NAMED: Record<string, string> = { Errand: 'orange', Work: 'blue', Home: 'brown', Deep: 'purple', Quick: 'green', Bug: 'red', Learning: 'yellow', Email: 'gray', Writing: 'pink', Finance: 'green', Health: 'red' }
const ROTATION = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink']
export const tagColor = (name: string) => NAMED[name] ?? ROTATION[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 8]

export function TagPill({ name }: { name: string }) {
  const { state } = useWS()
  const chosen = state.tags.find(t => t.name === name)?.color
  // A colour picked in Things wins; otherwise the prototype's.
  const color = chosen && chosen !== 'none' ? TAG_COLORS[chosen] ?? tagColor(name) : tagColor(name)
  return <span className={`pill c-${color}`}>{name}</span>
}

export const PRIORITY_LEVEL: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 }

export function PriorityMark({ priority }: { priority?: string }) {
  const level = PRIORITY_LEVEL[priority ?? 'none'] ?? 0
  if (!level) return null
  if (level === 4) return <span className="tprio p4" title="Urgent">!!</span>
  return <span className={`tprio p${level}`} title={`${priority} priority`}><i /><i /><i /></span>
}

export function Ring({ ratio, size = 16, color = 'var(--accent)' }: { ratio: number; size?: number; color?: string }) {
  const ir = 3.6
  return (
    <span className="ring">
      <svg width={size} height={size} viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="6.3" fill="none" stroke={color} strokeWidth="1.5" opacity=".55" />
        <circle cx="8" cy="8" r={ir / 2} fill="none" stroke={color} strokeWidth={ir}
          strokeDasharray={`${(ratio * Math.PI * ir).toFixed(2)} 99`} transform="rotate(-90 8 8)" />
      </svg>
    </span>
  )
}

export function checkboxClass(t: Task) {
  if (t.status === 'completed') return 'on'
  if (t.status === 'canceled') return 'x'
  if (t.state === 'in-progress') return 'prog'
  if (t.state === 'waiting') return 'wait'
  if (t.state === 'backlog') return 'backlog'
  return ''
}

export function Checkbox({ task, big }: { task: Task; big?: boolean }) {
  const { markDone, refresh } = useWS()
  const click = async (e: MouseEvent) => {
    e.stopPropagation()
    if (task.status === 'open') {
      markDone(task.id)
      if (e.shiftKey) await A.cancel(task.id); else await A.complete(task.id)
    } else {
      await A.reopen(task.id)
    }
    refresh()
  }
  return <span className={`tcb ${big ? 'big' : ''} ${checkboxClass(task)}`} role="checkbox" aria-checked={task.status !== 'open'}
    title="Complete (⇧-click cancels)" onClick={click} />
}

export interface RowOptions { where?: boolean; date?: boolean; star?: boolean }

export function TaskRow({ task, o = {}, selected, onSelect }: { task: Task; o?: RowOptions; selected?: boolean; onSelect?: (id: string, e: MouseEvent) => void }) {
  const ws = useWS()
  const { state, openPeek, page } = ws
  const done = task.status !== 'open'
  const qs = openQuestions(state, task.id).length
  const comments = state.comments[task.id]?.length ?? 0
  const isToday = task.list === 'today' || task.list === 'evening'
  const star = o.star !== false && isToday && page !== 'home'
    ? (task.list === 'evening' ? <span className="moonx">☾</span> : <span className="star">★</span>) : null
  const wd = task['waiting-days'] ?? 0
  const deadline = task.deadline && !done ? daysFromToday(task.deadline) : null

  if (task.type === 'project') {
    const p = progress(state, task.id)
    return (
      <div className={`tr ${selected ? 'sel' : ''}`} onClick={() => ws.nav('project:' + task.id)}>
        <Ring ratio={p.ratio} size={18} />
        <span className="tt"><span className="tx">{task.title || 'New Project'}</span></span>
        <span className="tm"><span className="muted" style={{ fontSize: 12.5 }}>{p.done}/{p.total}</span></span>
      </div>
    )
  }

  return (
    <div className={`tr ${selected || ws.peek === task.id ? 'sel' : ''} ${done ? 'done' : ''}`} data-trow={task.id}
      onClick={e => (onSelect ? onSelect(task.id, e) : openPeek(task.id))}
      onDoubleClick={() => openPeek(task.id)}>
      <Checkbox task={task} />
      <span className="tt">
        {star}
        <span className="tx">{task.title || 'New To-Do'}</span>
        {task.repeat && <span className="tiny" title={task.repeat}><Icon name="dbl" size={11} /></span>}
        {task.notes.trim() && <span className="tiny" title="Notes"><Icon name="doc" size={12} /></span>}
        {task.checklist.length > 0 && <span className="tiny">{task.checklist.filter(c => c.completed).length}/{task.checklist.length}</span>}
        {task.reminder && <span className="tiny">🔔 {new Date(task.reminder).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
        {o.where && place(task) && <span className="where">{place(task)}</span>}
      </span>
      <span className="tm">
        {qs > 0 ? <span className="qdot" title="Waiting on your answer"><Icon name="comment" size={13} />{qs}</span>
          : comments > 0 ? <span className="ccount"><Icon name="comment" size={13} />{comments}</span> : null}
        {task.state === 'waiting' && !done && task['waiting-on']
          ? <span className="wait">{wd ? `Waiting ${wd}d on ` : 'Waiting on '}{task['waiting-on']}</span>
          : task.person && !done ? <span className="forp">For {task.person}</span> : null}
        {shownTags(task).slice(0, 3).map(t => <TagPill key={t} name={t} />)}
        {task.agent && <Face who={task.agent} />}
        {deadline !== null && (
          <span className={`ddl ${deadline < 0 ? 'late' : deadline <= 2 ? 'soon' : ''}`}>
            ⚑ {deadline < 0 ? `${-deadline}d overdue` : deadline === 0 ? 'Today' : `${deadline}d left`}
          </span>
        )}
        {o.date && task['start-date'] && <span className="due">{relativeDay(task['start-date'])}</span>}
        {!done && <PriorityMark priority={task.priority} />}
      </span>
    </div>
  )
}

/** A list of rows plus Things' "New To-Do" line that types straight into the list. */
export function TaskList({ tasks, o, target, addLabel = 'New To-Do', startAdding, hideAddLine }: { tasks: Task[]; o?: RowOptions; target?: A.Target; addLabel?: string; startAdding?: number; hideAddLine?: boolean }) {
  const { refresh, toast } = useWS()
  const [adding, setAdding] = useState(false)
  useEffect(() => { if (startAdding) setAdding(true) }, [startAdding])
  const [text, setText] = useState('')

  const commit = async (again: boolean) => {
    const title = text.trim()
    if (!title || !target) { setAdding(false); setText(''); return }
    setText('')
    try {
      await A.addTodo(title, target)
      refresh()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add the to-do')
    }
    if (!again) setAdding(false)
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true) }
    if (e.key === 'Escape') { setAdding(false); setText('') }
  }

  return (
    <>
      <div className="tl">
        {tasks.map(t => <TaskRow key={t.id} task={t} o={o} />)}
        {adding && (
          <div className="tr">
            <span className="tcb" />
            <span className="tt"><span className="tx">
              <input autoFocus value={text} placeholder="New To-Do" onChange={e => setText(e.target.value)} onKeyDown={key} onBlur={() => commit(false)} />
            </span></span>
          </div>
        )}
      </div>
      {target && !adding && !hideAddLine && (
        <button className="addline" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> {addLabel}</button>
      )}
    </>
  )
}

/** An empty list: what goes here, in plain words, and the one thing to do about it. */
export function Empty({ emoji, title, text, action }: { emoji?: string; title: string; text?: string; action?: { label: string; run: () => void } }) {
  return (
    <div className={`tempty ${emoji ? '' : 'xquiet'}`} data-empty>
      {emoji && <div className="big">{emoji}</div>}<b>{title}</b>{text && <span className="xempty-t">{text}</span>}
      {action && <button className="tbtn xempty-a" onClick={action.run}>{action.label}</button>}
    </div>
  )
}
