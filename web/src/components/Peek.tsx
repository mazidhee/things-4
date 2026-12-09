import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useWS } from '../lib/context'
import * as A from '../lib/actions'
import { nativeAction } from '../lib/api'
import { ago, minutesText, relativeDay } from '../lib/dates'
import { openQuestions } from '../lib/lists'
import type { Task } from '../lib/types'
import { Face, Who } from './Face'
import { Icon } from './Icon'
import { MenuItem, Popover, usePop } from './Popover'
import { Checkbox, PriorityMark, TagPill } from './TaskRow'
import { iconFor } from '../lib/icons'
import { SendToCodeModal } from './SendToCode'

// The prototype's statuses and colours.
const FLOWS: [string, string, string][] = [
  ['backlog', 'Backlog', 'gray'], ['todo', 'To do', 'blue'], ['in-progress', 'In progress', 'orange'],
  ['waiting', 'Waiting', 'purple'], ['done', 'Done', 'green'], ['canceled', 'Canceled', 'red']
]
const PRIO_PILL: Record<string, [string, string]> = { urgent: ['Urgent', 'red'], high: ['High', 'orange'], medium: ['Medium', 'yellow'], low: ['Low', 'gray'] }
export function PriorityPill({ priority }: { priority?: string }) {
  const p = PRIO_PILL[priority ?? 'none']
  return p ? <span className={`pill c-${p[1]}`}>{p[0]}</span> : null
}
const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent']
import { ENGINES, PERSONAS } from '../lib/agents'

export function FlowPill({ flow }: { flow?: string }) {
  const f = FLOWS.find(x => x[0] === flow) ?? FLOWS[1]
  return <span className={`pill status c-${f[2]}`}>{f[1]}</span>
}

function whenLabel(t: Task) {
  if (t.list === 'evening') return '☾ This Evening'
  if (t.list === 'today') return '★ Today'
  if (t['start-date']) return relativeDay(t['start-date'], true)
  if (t.bucket === 'someday') return '📦 Someday'
  if (t.bucket === 'inbox') return ''
  return 'Anytime'
}

/** One property row; clicking the value opens its editor. */
function Prop({ icon, label, children, menu }: { icon: string; label: string; children: ReactNode; menu?: (close: () => void) => ReactNode }) {
  const [anchor, open, close] = usePop()
  const empty = children === '' || children === null || children === undefined || children === false
  return (
    <div className="prop">
      <div className="k"><Icon name={icon} size={15} />{label}</div>
      <div className={`v ${empty ? 'empty' : ''}`} onClick={e => menu && open(e.currentTarget)}>{empty ? 'Empty' : children}</div>
      {anchor && menu && <Popover anchor={anchor} onClose={close}>{menu(close)}</Popover>}
    </div>
  )
}

/** A text box inside a menu: type and press Return. Things parses dates like "fri" or "in 3 days". */
function TypeIn({ placeholder, initial = '', onSubmit }: { placeholder: string; initial?: string; onSubmit: (v: string) => void }) {
  const [v, setV] = useState(initial)
  return (
    <div style={{ padding: '4px 10px 6px' }}>
      <input autoFocus value={v} placeholder={placeholder} onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onSubmit(v.trim()) }}
        style={{ width: '100%', border: '1px solid var(--line2)', borderRadius: 4, padding: '5px 8px', background: 'transparent', color: 'inherit', font: 'inherit' }} />
    </div>
  )
}

export function Peek() {
  const ws = useWS()
  const { state, peek, openPeek, refresh, toast, peekMode, setPeekMode } = ws
  const [modeAnchor, openMode, closeMode] = usePop()
  const [sending, setSending] = useState(false)
  const [moreAnchor, openMore, closeMore] = usePop()
  const task = peek ? state.tasks.find(t => t.id === peek) : undefined

  useEffect(() => {
    if (!peek) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement || (document.activeElement as HTMLElement)?.isContentEditable)) openPeek(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [peek, openPeek])

  if (!task) return <div className={`peek ${peekMode}`} />

  const set = async (changes: Record<string, unknown>, close?: () => void) => {
    close?.()
    try { await A.update(task.id, changes); refresh() } catch (e) { toast(e instanceof Error ? e.message : 'That didn’t work') }
  }
  const qs = openQuestions(state, task.id)
  const comments = state.comments[task.id] ?? []
  const project = task.project

  return (
    <>
    {peekMode === 'center' && <div className="xpeekveil on" onClick={() => openPeek(null)} />}
    {sending && task.repo && <SendToCodeModal task={task} repo={task.repo} onClose={() => setSending(false)} />}
    <div className={`peek on ${peekMode}`}>
      <div className="ptop">
        <button className="ib" title="Close (Esc)" onClick={() => openPeek(null)}><Icon name={peekMode === 'side' ? 'dbl' : 'close'} /></button>
        <button className="ib" title="Open as: side peek, center peek or full page" onClick={e => openMode(e.currentTarget)}><Icon name="open" /></button>
        {modeAnchor && (
          <Popover anchor={modeAnchor} onClose={closeMode}>
            <div className="ph">Open pages in</div>
            <MenuItem checked={peekMode === 'side'} onClick={() => { closeMode(); setPeekMode('side') }}>▯ Side peek</MenuItem>
            <MenuItem checked={peekMode === 'center'} onClick={() => { closeMode(); setPeekMode('center') }}>▢ Center peek</MenuItem>
            <MenuItem checked={peekMode === 'full'} onClick={() => { closeMode(); setPeekMode('full') }}>⛶ Full page</MenuItem>
          </Popover>
        )}
        <span className="muted" style={{ fontSize: 13, marginLeft: 6 }}>🔒 Personal{project ? ` / ${iconFor(state, project.id, project.title, 'project')} ${project.title}` : task.area ? ` / ${iconFor(state, task.area.id, task.area.title, 'area')} ${task.area.title}` : ''}</span>
        <span style={{ flex: 1 }} />
        {task.repo && task.status === 'open' && <button className="ib xsendcc" title={`Send to Claude Code in ${task.repo}`} onClick={() => setSending(true)}>✻</button>}
        <button className="ib" title="Start focus timer" onClick={() => nativeAction('focus', { id: task.id })}><Icon name="sun" size={15} /></button>
        <button className="ib" title="More" onClick={e => openMore(e.currentTarget)}><Icon name="dots" /></button>
        {moreAnchor && (
          <Popover anchor={moreAnchor} onClose={closeMore}>
            <MenuItem onClick={() => { closeMore(); nativeAction('focus', { id: task.id }) }}>☀️ Start a 25-minute focus</MenuItem>
            <MenuItem onClick={() => { closeMore(); nativeAction('breakDown', { id: task.id }) }}>🪜 Break it down…</MenuItem>
            {task.repo && <MenuItem onClick={() => { closeMore(); setSending(true) }}>✻ Send to Claude Code…</MenuItem>}
            <MenuItem onClick={async () => { closeMore(); await A.update(task.id, { 'left-off': prompt('Where did you leave off?', task['left-off'] ?? '') ?? task['left-off'] ?? '' }); refresh() }}>🔖 Where I left off…</MenuItem>
            <div className="mdiv" />
            <MenuItem onClick={async () => { closeMore(); await A.trash(task.id); openPeek(null); refresh(); toast('Moved to Trash') }}>🗑 Move to Trash</MenuItem>
          </Popover>
        )}
      </div>
      <div className="pscroll">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <Checkbox task={task} big />
          <EditableTitle key={task.id} value={task.title} onSave={title => set({ title })} />
        </div>
        {task['left-off'] && (
          <div className="leftoff">🔖<div className="lo"><b>Left off:</b> {task['left-off']} {task['left-off-at'] && <span className="muted">· {ago(task['left-off-at'])}</span>}</div>
            <span className="x" onClick={() => { const v = prompt('Where did you leave off?', task['left-off'] ?? ''); if (v !== null) set({ 'left-off': v }) }}>Edit</span>
            <span className="x" onClick={() => set({ 'left-off': '' })}>Clear</span></div>
        )}
        <div className="props">
          <Prop icon="cal" label="When" menu={close => (<>
            <MenuItem onClick={() => set({ when: 'today' }, close)}>★ Today</MenuItem>
            <MenuItem onClick={() => set({ when: 'evening' }, close)}>☾ This Evening</MenuItem>
            <MenuItem onClick={() => set({ when: 'tomorrow' }, close)}>Tomorrow</MenuItem>
            <MenuItem onClick={() => set({ when: 'anytime' }, close)}>Anytime</MenuItem>
            <MenuItem onClick={() => set({ when: 'someday' }, close)}>📦 Someday</MenuItem>
            <div className="mdiv" />
            <TypeIn placeholder="fri, in 3 days, 12 dec, tomorrow 9am…" onSubmit={v => v && set({ when: v }, close)} />
          </>)}>
            {whenLabel(task)}{task.reminder && <span className="muted"> 🔔 {new Date(task.reminder).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
          </Prop>
          <Prop icon="cal" label="Deadline" menu={close => (<>
            <TypeIn placeholder="friday, in 2 weeks, 2026-12-20…" initial={task.deadline ?? ''} onSubmit={v => set({ deadline: v }, close)} />
            {task.deadline && <MenuItem onClick={() => set({ deadline: '' }, close)}>Clear deadline</MenuItem>}
          </>)}>
            {task.deadline ? <span className="due">⚑ {relativeDay(task.deadline, true)}</span> : ''}
          </Prop>
          <Prop icon="status" label="Status" menu={close => FLOWS.map(([k, l]) => (
            <MenuItem key={k} checked={task.state === k} onClick={() => set(k === 'done' ? { completed: true } : k === 'canceled' ? { canceled: true } : { state: k }, close)}>{l}</MenuItem>
          ))}>
            <FlowPill flow={task.status === 'completed' ? 'done' : task.status === 'canceled' ? 'canceled' : task.state} />
            {task.state === 'waiting' && task['waiting-on'] && <span className="muted"> on {task['waiting-on']}</span>}
          </Prop>
          <Prop icon="select" label="Priority" menu={close => PRIORITIES.map(p => (
            <MenuItem key={p} checked={(task.priority ?? 'none') === p} onClick={() => set({ priority: p }, close)}>
              <PriorityMark priority={p} /> {p === 'none' ? 'No priority' : p[0].toUpperCase() + p.slice(1)}
            </MenuItem>
          ))}>
            {task.priority && task.priority !== 'none' ? <PriorityPill priority={task.priority} /> : ''}
          </Prop>
          <Prop icon="sort" label="Estimate" menu={close => (<>
            {[15, 30, 60, 120].map(m => <MenuItem key={m} onClick={() => set({ estimate: String(m) }, close)}>{minutesText(m)}</MenuItem>)}
            <TypeIn placeholder="45, 1.5h…" onSubmit={v => set({ estimate: v }, close)} />
            {task.estimate_minutes ? <MenuItem onClick={() => set({ estimate: '' }, close)}>No estimate</MenuItem> : null}
          </>)}>
            {minutesText(task.estimate_minutes)}
          </Prop>
          <Prop icon="select" label="Tags" menu={close => (<>
            {state.tags.map(t => (
              <MenuItem key={t.name} checked={task.tags.includes(t.name)}
                onClick={() => set({ tags: task.tags.includes(t.name) ? task.tags.filter(x => x !== t.name) : [...task.tags, t.name] }, close)}>
                <TagPill name={t.name} />
              </MenuItem>
            ))}
            <TypeIn placeholder="New tag…" onSubmit={v => v && set({ 'add-tags': [v] }, close)} />
          </>)}>
            {task.tags.length ? task.tags.map(t => <TagPill key={t} name={t} />) : ''}
          </Prop>
          <Prop icon="doc" label="List" menu={close => (<>
            <MenuItem onClick={() => set({ list: 'inbox' }, close)}>📥 Inbox</MenuItem>
            {state.areas.map(a => <MenuItem key={a.id} onClick={() => set({ 'list-id': a.id }, close)}>📂 {a.title}</MenuItem>)}
            {state.tasks.filter(p => p.type === 'project' && p.status === 'open').map(p => (
              <MenuItem key={p.id} checked={task['project-id'] === p.id} onClick={() => set({ 'list-id': p.id }, close)}>◔ {p.title}</MenuItem>
            ))}
          </>)}>
            {project ? `${iconFor(state, project.id, project.title, 'project')} ${project.title}` : task.area ? `${iconFor(state, task.area.id, task.area.title, 'area')} ${task.area.title}` : task.bucket === 'inbox' ? '📥 Inbox' : ''}
          </Prop>
          <Prop icon="bolt" label="Repeat">{task.repeat ?? ''}</Prop>
          <Prop icon="person" label="For" menu={close => (
            <TypeIn placeholder="Who is this for?" initial={task.person ?? ''} onSubmit={v => set({ person: v }, close)} />
          )}>{task.person ?? ''}</Prop>
          <Prop icon="sun" label="Focus" menu={close => (<>
            {[25, 50, 90].map(m => <MenuItem key={m} onClick={() => { close(); nativeAction('focus', { id: task.id, minutes: m }) }}>Start a {m}-minute focus</MenuItem>)}
          </>)}>{task.tracked_minutes ? `${minutesText(task.tracked_minutes)} focused` : ''}</Prop>
          <Prop icon="agent" label="Assignee" menu={close => (<>
            {PERSONAS.map(a => <MenuItem key={a} checked={task.agent === a} onClick={() => set({ agent: a }, close)}><Face who={a} /> {a}</MenuItem>)}
            <div className="ph">Project sessions</div>
            {ENGINES.map(a => <MenuItem key={a} checked={task.agent === a} onClick={() => set({ agent: a }, close)}><Face who={a} /> {a}</MenuItem>)}
            {task.agent && <><div className="mdiv" /><MenuItem onClick={() => set({ agent: '' }, close)}>No agent</MenuItem></>}
          </>)}>
            {task.agent ? <Who name={task.agent} /> : ''}
          </Prop>

        </div>

        <Checklist task={task} />

        {(<>
          <div className="hr" />
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--fg2)', marginBottom: 2 }}>Comments</div>
          {comments.map(c => (
            <div className="cmt" key={c.id}>
              <Face who={c['from-user'] ? 'You' : c.author} size="m" />
              <div className="cb">
                <div className="cm"><b>{c['from-user'] ? 'You' : c.author}</b>
                  {c.kind === 'question' && <span className={`qtag ${c.answered ? 'ok' : ''}`}>{c.answered ? 'Answered' : 'Question'}</span>}
                  {c.kind === 'update' && <span className="utag">Update</span>}
                  <span className="t">{ago(c.created)}</span></div>
                <div className="ctext">{c.text}</div>
              </div>
            </div>
          ))}
          <Composer key={task.id} placeholder={qs.length ? `Answer ${qs[qs.length - 1].author}…` : task.agent ? `Comment for ${task.agent}… (type @ to mention)` : 'Add a comment… (@ an agent to ask it)'}
            onSend={async text => { await A.comment(task.id, text); refresh() }} />
        </>)}

        <div className="hr" />
        <Notes key={task.id} value={task.notes} onSave={notes => set({ notes })} />
      </div>
    </div>
    </>
  )
}

function EditableTitle({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLHeadingElement>(null)
  return (
    <h1 ref={ref} className="title" style={{ flex: 1 }} contentEditable suppressContentEditableWarning spellCheck={false}
      onBlur={e => { const v = e.currentTarget.textContent?.trim() ?? ''; if (v && v !== value) onSave(v) }}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ref.current?.blur() } }}>
      {value === 'New To-Do' ? '' : value}
    </h1>
  )
}

function Checklist({ task }: { task: Task }) {
  const { refresh } = useWS()
  const [text, setText] = useState('')
  const done = task.checklist.filter(c => c.completed).length
  return (<>
    <div className="psec">Checklist<span className="grow" /><span className="muted" style={{ fontWeight: 400, fontSize: 12.5 }}>{task.checklist.length ? `${done} of ${task.checklist.length}` : ''}</span></div>
    {task.checklist.map(c => (
      <div key={c.id} className={`tchk ${c.completed ? 'done' : ''}`}>
        <span className={`tcb ${c.completed ? 'on' : ''}`} onClick={async () => { await A.toggleChecklistItem(task.id, c.id); refresh() }} />
        <span className="ct">{c.title}</span>
        <span className="del" onClick={async () => { await A.update(task.id, { 'delete-checklist-item': c.id }); refresh() }}><Icon name="close" size={12} /></span>
      </div>
    ))}
    <div className="tchk" style={{ border: 0 }}>
      <Icon name="plus" size={14} />
      <input type="text" placeholder="Add a step" value={text} onChange={e => setText(e.target.value)}
        onKeyDown={async e => {
          if (e.key === 'Enter' && text.trim()) { const t = text.trim(); setText(''); await A.update(task.id, { 'append-checklist-items': [t] }); refresh() }
        }} />
    </div>
  </>)
}

function Composer({ placeholder, onSend }: { placeholder: string; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const send = async () => { const t = text.trim(); if (!t) return; setText(''); await onSend(t) }
  return (
    <div className="composer">
      <Face who="You" size="m" />
      <textarea rows={1} value={text} placeholder={placeholder} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
      <button className="send" disabled={!text.trim()} onClick={send} title="Send"><Icon name="up" size={14} /></button>
    </div>
  )
}

/** Notes as Markdown text for now; the block editor replaces this next. */
function Notes({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }
  }, [v])
  return (
    <textarea ref={ref} className="notes-area" value={v} placeholder="Notes" onChange={e => setV(e.target.value)}
      onBlur={() => { if (v !== value) onSave(v) }} />
  )
}
