import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { trashMany } from '../lib/undo'
import { markOnboarding } from '../lib/onboarding'
import { useWS } from '../lib/context'
import { isEngine, PERSONA_ROLE, PERSONAS, personaOf } from '../lib/agents'
import { iconFor } from '../lib/icons'
import type { Task } from '../lib/types'
import { Face } from '../components/Face'
import { Icon } from '../components/Icon'
import { plain, stepWords, subscribe, type Activity, type ChatState, type ChatSummary, type Message, type TurnStep, type TurnSteps } from './plain'
import { Block, pieces } from './blocks'
import { Squiggle } from './Squiggle'
import { ModelPicker } from './ModelPicker'
import { FilesView, MessageFiles, filesOf } from './files'
import { IconGlyph, isEmojiIcon } from '../components/IconPicker'
import './chat.css'

export type ChatContext = { title: string; icon?: string; pageId?: string; kind?: string }

/* ---------- Which Plain agent a persona is ---------- */
let agentIds: Promise<Map<string, string>> | null = null
function agentIdFor(persona: string): Promise<string | null> {
  // The personal agent (Dee, once Plain) is the main chat; the others are Plain's agents by name.
  if (persona === PERSONAS[0] || persona === 'Plain' || persona === 'Dee') return Promise.resolve(null)
  agentIds ??= plain.agents().then(list => new Map(list.map(a => [a.name.toLowerCase(), a.id]))).catch(e => { agentIds = null; throw e })
  return agentIds.then(m => m.get(persona.toLowerCase()) ?? null)
}

/** Sends a message into an agent's chat from elsewhere in Things 4 (an @mention on a page). */
export async function sendToAgent(persona: string, text: string, displayText?: string) {
  const agentId = await agentIdFor(persona)
  const st = await plain.state(agentId)
  return plain.send({ agentId, threadId: st.threadId, text, ...(displayText ? { displayText } : {}) })
}

/* ---------- Words ---------- */
function when(iso: string) {
  const t = new Date(iso).getTime(), m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const d = new Date(iso)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const hm = d.toTimeString().slice(0, 5)
  return d >= today ? hm : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${hm}`
}
/** The model gets what's attached in front of the owner's words: "[In Things 4: 🧾 recon (project id) | 📄 Spec (page id)]". */
const ctxWords = (c: ChatContext) => `${isEmojiIcon(c.icon) ? c.icon + ' ' : ''}${c.title.replace(/[|\]]/g, ' ')}${c.kind || c.pageId ? ` (${[c.kind, c.pageId].filter(Boolean).join(' ')})` : ''}`
const framed = (text: string, cs: ChatContext[]) => (cs.length ? `[In Things 4: ${cs.map(ctxWords).join(' | ')}]\n${text}` : text)
const CTX = /^\[In Things 4[^\]]*\]\n?/
/** What the owner sees of their own message: never the context line Things added. */
const shownText = (m: Message) => m.displayText ?? m.text.replace(CTX, '')
/** The chips a sent message carried, read back from its context line (older ones said "looking at:"). */
function sentContexts(m: Message): ChatContext[] {
  const line = CTX.exec(m.text)?.[0]
  if (!line) return []
  return line.replace(/^\[In Things 4(?:, looking at)?:\s*/, '').replace(/\]\n?$/, '').split(' | ').map(item => {
    const k = /\s\((\w+)(?:\s([^)]*))?\)\s*$/.exec(item)
    const label = (k ? item.slice(0, k.index) : item).trim()
    const icon = /^\p{Extended_Pictographic}\uFE0F?/u.exec(label)?.[0]
    return { title: icon ? label.slice(icon.length).trim() : label, icon, kind: k?.[1], pageId: k?.[2] }
  }).filter(c => c.title)
}
/** Older Plain relayed its own words back into the chat as the owner's ("Wren: …", "Plain: …"); they're the agent's. */
const ECHO = /^(?:Wren|Plain):\s+/
const echoed = (m: Message) => m.role === 'user' && ECHO.test(m.text)
/** The chat's title: the owner's first real message. */
export const chatTitle = (t: string) => t.replace(ECHO, '').replace(/^\[In Things 4[^\]]*\]\s*/, '').split('\n')[0].trim()

/* ---------- A small Markdown for replies (paragraphs, lists, quotes, tables, bold, italic, code, links) ---------- */
/** Links inside Plain point at Plain's own pages ("/calendar"); in Things they go to the matching page, or stay words. */
const HERE: Record<string, string> = { '/calendar': 'upcoming', '/today': 'home', '/inbox': 'inbox', '/upcoming': 'upcoming' }
function Link({ href, children }: { href: string; children: ReactNode }) {
  const { nav } = useWS()
  if (/^(https?:|mailto:)/i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>
  const page = HERE[href.replace(/[?#].*$/, '').replace(/\/$/, '')]
  return page ? <a href={'#' + page} onClick={e => { e.preventDefault(); nav(page) }}>{children}</a> : <>{children}</>
}
function inline(s: string, key = ''): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|~~[^~]+~~)/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const t = m[0], k = `${key}-${i++}`
    if (t.startsWith('**')) out.push(<b key={k}>{inline(t.slice(2, -2), k)}</b>)
    else if (t.startsWith('`')) out.push(<code key={k} className="inline-code">{t.slice(1, -1).trim()}</code>)
    else if (t.startsWith('[')) { const mm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t)!; out.push(<Link key={k} href={mm[2]}>{mm[1]}</Link>) }
    else if (t.startsWith('~~')) out.push(<s key={k}>{t.slice(2, -2)}</s>)
    else out.push(<i key={k}>{t.slice(1, -1)}</i>)
    last = m.index + t.length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
const isRule = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
function Para({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  // Some of Plain's messages were escaped for Telegram (a backslash before "." or "-"): the backslashes aren't words.
  const lines = text.replace(/\\([_*[\]()~`>#+\-=|{}.!\\])/g, '$1').split('\n').map(l => l.trimEnd())
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    let m: RegExpMatchArray | null
    if (!line.trim()) { i++; continue }
    // A table: a header row, its |---| rule, then rows.
    if (line.trim().startsWith('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
      const head = cells(line), rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]))
      blocks.push(
        <div key={`t${i}`} className="xm-table"><table>
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `th${i}-${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, j) => <td key={j}>{inline(r[j] ?? '', `td${i}-${ri}-${j}`)}</td>)}</tr>)}</tbody>
        </table></div>,
      )
      continue
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push(<blockquote key={`q${i}`}><Para text={quote.join('\n')} /></blockquote>)
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push(<hr key={`h${i}`} />); i++; continue }
    const bullet = /^\s*[-*•]\s+(.*)/, number = /^\s*\d+[.)]\s+(.*)/
    if (bullet.test(line) || number.test(line)) {
      const ordered = !bullet.test(line), re = ordered ? number : bullet, items: string[] = []
      const start = ordered ? parseInt(line, 10) || 1 : 1
      for (;;) {
        if (i < lines.length && (m = lines[i].match(re))) { items.push(m[1]); i++; continue }
        // A blank line between items keeps one list (so numbering doesn't restart at 1).
        let k = i
        while (k < lines.length && !lines[k].trim()) k++
        if (k > i && k < lines.length && re.test(lines[k])) { i = k; continue }
        break
      }
      const lis = items.map((it, j) => <li key={j}>{inline(it, `${i}-${j}`)}</li>)
      blocks.push(ordered ? <ol key={`l${i}`} start={start === 1 ? undefined : start}>{lis}</ol> : <ul key={`l${i}`}>{lis}</ul>)
      continue
    }
    if ((m = line.match(/^#{1,6}\s+(.*)/))) blocks.push(<p key={i} className="xm-h"><b>{inline(m[1].replace(/^\*\*(.*)\*\*$/, '$1'), `${i}`)}</b></p>)
    else blocks.push(<p key={i}>{inline(line, `${i}`)}</p>)
    i++
  }
  return <div className="xm-txt">{blocks}</div>
}

/** A reply: its words, and any rich blocks in it (next steps, a schedule, to-dos, sources…). */
function Text({ text, onPrompt }: { text: string; onPrompt?: (t: string) => void }) {
  return <>{pieces(text).map((p, i) => p.kind === 'text' ? <Para key={i} text={p.text} /> : <Block key={i} lang={p.lang} body={p.body} onPrompt={onPrompt ?? (() => {})} />)}</>
}

/* ---------- Pieces of a conversation ---------- */
/** What the owner said. A long paste folds to its first lines, like Claude's own chat. */
function Said({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 700 || text.split('\n').length > 12
  if (!long) return <>{text}</>
  return (
    <>
      <div className={open ? '' : 'xm-fold'}>{text}</div>
      <button className="xm-more" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</button>
    </>
  )
}

/** A step in words. Plain's generic app tool names the action it ran ("MAC_PLAN_RANGE …") in its detail. */
function stepText(s: TurnStep) {
  const action = /^(MAC_[A-Z_]+|[a-z]+_[a-z_]+)/.exec(s.detail ?? '')?.[1]
  return ['apps', 'app', 'mac'].includes(s.tool.toLowerCase()) && action ? stepWords(action) : stepWords(s.tool)
}
function Steps({ steps }: { steps: TurnSteps | undefined }) {
  const [open, setOpen] = useState(false)
  if (!steps || !steps.steps.length) return null
  const words = [...new Set(steps.steps.map(stepText))]
  return (
    <div className="xm-steps">
      <button className="xm-thought" onClick={() => setOpen(!open)} title={words.join(' · ')}>
        <span>{steps.ms && steps.ms >= 1000 ? `Thought for ${steps.ms >= 60000 ? Math.round(steps.ms / 60000) + 'm' : Math.round(steps.ms / 1000) + 's'}` : 'Thought'}</span>
        <span className={`xm-chev ${open ? 'on' : ''}`}><Icon name="chev" size={11} /></span>
      </button>
      {open && <div className="xm-steplist">{steps.steps.map(s => <div key={s.id} className={`xm-step ${s.ok ? '' : 'bad'}`}>{stepText(s)}{s.site ? <span className="d"> · {s.site}</span> : null}</div>)}</div>}
    </div>
  )
}

function TaskCard({ task }: { task: Task }) {
  const { openPeek } = useWS()
  const done = task.status === 'completed'
  const asks = task['open-questions'] ?? 0
  const state = done ? ['Done', 'green'] : asks ? ['Needs your input', 'yellow'] : task.state === 'in-progress' ? ['Working', 'blue'] : ['Queued', 'gray']
  const where = task.project?.title ?? task.area?.title ?? 'Things'
  return (
    <div className={`xm-task ${done ? 'done' : ''}`} onClick={() => openPeek(task.id)} role="button">
      <span className="ck">{done && <Icon name="check" size={11} />}</span>
      <span className="tt"><b>{task.title}</b><span>{where}{task.agent ? ` · ${isEngine(task.agent) ? task.agent + ' session' : task.agent}` : ''}</span></span>
      <span className="st">{task.agent && <Face who={task.agent} size="s" />}<span className={`pill status c-${state[1]}`}>{state[0] === 'Working' && <span className="xspin" />}{state[0]}</span></span>
    </div>
  )
}

/** What a turn did to the owner's things, as one card (Notion's "Created … · Undo"). */
function ResultCard({ tasks, worked }: { tasks: Task[]; worked: string[] }) {
  const { refresh, toast } = useWS()
  const [undone, setUndone] = useState(false)
  if (!tasks.length && !worked.length) return null
  // Nothing to undo or list: one quiet line, not a card.
  if (!tasks.length) return <div className="xm-did"><Icon name="check" size={12} />{worked.join(' · ')}</div>
  const undo = async () => {
    try {
      setUndone(true)
      await trashMany({ refresh, toast }, tasks, `Moved ${tasks.length === 1 ? 'the to-do' : `${tasks.length} to-dos`} to the Trash`, () => setUndone(false))
    } catch { setUndone(false); toast('Couldn’t undo that') }
  }
  const head = tasks.length ? `Created ${tasks.length} to-do${tasks.length === 1 ? '' : 's'}` : worked[0]
  return (
    <div className={`xm-rc ${undone ? 'undone' : ''}`}>
      <div className="rh"><Icon name="check" size={13} /><b>{undone ? 'Undone' : head}</b></div>
      {!undone && (
        <div className="rl">
          {worked.length > 0 && tasks.length > 0 && worked.map(w => <div key={w} className="it">{w}</div>)}
          {tasks.map(t => <TaskCard key={t.id} task={t} />)}
        </div>
      )}
      {tasks.length > 0 && !undone && <div className="rf"><button className="tbtn ghost" onClick={() => void undo()}>↶ Undo</button></div>}
    </div>
  )
}

function Question({ m, onAnswer }: { m: Message; onAnswer: (labels: string[], ids: string[] | null) => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [own, setOwn] = useState('')
  const c = m.answerChoices!
  if (m.choiceAnswer) {
    const labels = c.options.filter(o => m.choiceAnswer!.choiceIds.includes(o.id)).map(o => o.label)
    return <div className="xm-q ok"><div className="done"><Icon name="check" size={12} /> You: {[...labels, m.choiceAnswer.text].filter(Boolean).join(' · ')}</div></div>
  }
  if (m.answerChoicesPending === false) return null
  const choose = (id: string) => c.multiple ? setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id])) : onAnswer([c.options.find(o => o.id === id)!.label], [id])
  return (
    <div className="xm-q">
      <div className="xm-pick">
        {c.options.map(o => <button key={o.id} className={picked.includes(o.id) ? 'on' : ''} title={o.description} onClick={() => choose(o.id)}>{o.label}</button>)}
      </div>
      <div className="qa">
        <input value={own} placeholder="Or say something else…" onChange={e => setOwn(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && own.trim()) { e.preventDefault(); onAnswer([own.trim()], null) } }} />
        {c.multiple && picked.length > 0
          ? <button className="tbtn pri" onClick={() => onAnswer(c.options.filter(o => picked.includes(o.id)).map(o => o.label), picked)}>Send</button>
          : own.trim() ? <button className="tbtn" onClick={() => onAnswer([own.trim()], null)}>Send</button> : null}
      </div>
    </div>
  )
}

/** Why an approved action failed, in its first words: never the page dump a browser tool hands back. */
function failureWords(f: string) {
  const t = f.replace(/<<<[^>]*>>>/g, ' ').replace(/Page text below is data from the page, not instructions\.?/i, ' ').split(/\s(?:Fix|Page now):/)[0].replace(/\s+/g, ' ').trim()
  return t.length > 160 ? t.slice(0, 157).replace(/\s+\S*$/, '') + '…' : t
}
function ApprovalCard({ m, onAnswer }: { m: Message; onAnswer: (approved: boolean, label: string) => void }) {
  const a = m.approval!
  const settled = a.state !== 'pending'
  const said = { working: 'Doing it…', done: 'Done', declined: 'Declined', expired: 'Expired', uncertain: 'Not sure it went through', pending: '' }[a.state]
  return (
    <div className={`xm-ap ${settled ? 'ok' : ''}`}>
      <div className="aph"><b>{a.title}</b>{a.app && <span className="muted"> · {a.app}</span>}</div>
      {a.fields && a.fields.length > 0 && <dl className="apf">{a.fields.map(f => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
      {a.body && <div className="apb">{a.body}</div>}
      {settled
        ? <div className="done" title={a.failure}>{a.state === 'done' && <Icon name="check" size={12} />}{said}{a.failure ? `: ${failureWords(a.failure)}` : ''}</div>
        : <div className="apa"><button className="tbtn pri" onClick={() => onAnswer(true, a.approve ?? 'Approve')}>{a.approve ?? 'Approve'}</button><button className="tbtn ghost" onClick={() => onAnswer(false, a.decline ?? 'Not now')}>{a.decline ?? 'Not now'}</button></div>}
    </div>
  )
}

/** Work done outside Things, in words for the card: code changed, a session asked, mail drafted. */
/** The pages the agent actually opened this turn, so a claim about a source can be checked. */
function Opened({ sites }: { sites: TurnSteps['opened'] }) {
  const [open, setOpen] = useState(false)
  if (!sites?.length) return null
  return (
    <div className="xm-opened">
      <button className="h" onClick={() => setOpen(o => !o)} title="Pages this agent opened while answering">
        Opened: {sites.map(o => o.host).join(', ')}
      </button>
      {open && <div className="xm-openlist">{sites.flatMap(o => o.urls).map(u => <a key={u} href={u} target="_blank" rel="noreferrer">{u.replace(/^https?:\/\/(www\.)?/, '')}</a>)}</div>}
    </div>
  )
}

function workedIn(steps: TurnSteps | undefined): string[] {
  const tools = new Set((steps?.steps ?? []).map(s => (/^(MAC_[A-Z_]+)/.exec(s.detail ?? '')?.[1] ?? s.tool).toUpperCase()))
  const out: string[] = []
  if (['MAC_CODE_SEND', 'MAC_CODE_HANDOFF'].some(t => tools.has(t))) out.push('Handed it to Claude Code')
  if (tools.has('MAC_PAGE_WRITE')) out.push('Updated the project page')
  if (tools.has('MAC_PLAN_APPLY')) out.push('Put the plan on your calendar')
  return out
}

/* ---------- @: point at a project, page, to-do or agent ---------- */
type Pick = ChatContext & { group: string; sub?: string }
function useMentionables(query: string): Pick[] {
  const { state } = useWS()
  return useMemo(() => {
    const q = query.toLowerCase()
    const hit = (t: string) => !q || t.toLowerCase().includes(q)
    const projects = state.tasks.filter(t => t.type === 'project' && t.status === 'open' && hit(t.title)).slice(0, 4)
      .map(t => ({ group: 'Projects', title: t.title, icon: iconFor(state, t.id, t.title, 'project'), kind: 'project', pageId: t.id, sub: t.area?.title }))
    const pages = state.pages.filter(p => hit(p.title || 'Untitled')).slice(0, 3)
      .map(p => ({ group: 'Pages', title: p.title || 'Untitled', icon: p.icon || '📄', kind: 'page', pageId: p.id, sub: state.pages.find(x => x.id === p.parent)?.title }))
    const todos = q ? state.tasks.filter(t => t.type === 'to-do' && t.status === 'open' && hit(t.title)).slice(0, 3)
      .map(t => ({ group: 'To-dos', title: t.title, icon: '☐', kind: 'todo', pageId: t.id, sub: t.project?.title ?? t.area?.title })) : []
    const agents = PERSONAS.filter(hit).map(a => ({ group: 'Agents', title: a, icon: '@', kind: 'agent' }))
    return [...projects, ...pages, ...todos, ...agents]
  }, [state, query])
}
function MentionMenu({ items, at, choose }: { items: Pick[]; at: number; choose: (p: Pick) => void }) {
  if (!items.length) return <div className="xat"><div className="xat-none">Nothing matches</div></div>
  let last = ''
  return (
    <div className="xat" role="listbox">
      {items.map((p, i) => {
        const head = p.group !== last ? <div className="g">{p.group}</div> : null
        last = p.group
        return (
          <div key={p.group + (p.pageId ?? p.title)}>
            {head}
            <div className={`o ${i === at ? 'on' : ''}`} role="option" aria-selected={i === at} onMouseDown={e => { e.preventDefault(); choose(p) }}>
              {p.kind === 'agent' ? <Face who={p.title} size="s" /> : <span className="e"><IconGlyph icon={p.icon} size={16} /></span>}<span className="t">{p.title}</span>{p.sub && <span className="m">{p.sub}</span>}
            </div>
          </div>
        )
      })}
      <div className="ft">↑↓ to move · ↵ to add · esc to close</div>
    </div>
  )
}

/* ---------- A question docked above the composer (Claude, Perplexity): numbered, keyboard first ---------- */
const isOpenQuestion = (m: Message) => !!m.answerChoices && !m.choiceAnswer && m.answerChoicesPending !== false
function DockedQuestion({ questions, onAnswer, onSkip }: {
  questions: Message[]
  onAnswer: (m: Message, labels: string[], ids: string[] | null) => void
  onSkip: () => void
}) {
  const [page, setPage] = useState(0)
  const m = questions[Math.min(page, questions.length - 1)]
  const c = m.answerChoices!
  const [at, setAt] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [own, setOwn] = useState('')
  const ownBox = useRef<HTMLInputElement>(null)
  const rows = c.options.length + 1 // the last row is always "Something else"
  useEffect(() => { setAt(0); setPicked([]); setOwn('') }, [m.id])
  const question = (m.text || '').replace(/^⚠\uFE0F?\s*/, '').split('\n').filter(Boolean).pop() ?? 'Your answer'
  const choose = (i: number) => {
    if (i >= c.options.length) { setAt(i); ownBox.current?.focus(); return }
    const o = c.options[i]
    if (c.multiple) setPicked(p => (p.includes(o.id) ? p.filter(x => x !== o.id) : [...p, o.id]))
    else onAnswer(m, [o.label], [o.id])
  }
  const send = () => {
    if (own.trim()) return onAnswer(m, [own.trim()], null)
    if (c.multiple && picked.length) return onAnswer(m, c.options.filter(o => picked.includes(o.id)).map(o => o.label), picked)
    if (at < c.options.length) choose(at)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.activeElement === ownBox.current) { if (e.key === 'Escape') ownBox.current?.blur(); return }
      if ((e.target as HTMLElement)?.closest('textarea, input, [contenteditable]')) return
      if (/^[1-9]$/.test(e.key) && Number(e.key) <= rows) { e.preventDefault(); choose(Number(e.key) - 1) }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(i => (i + 1) % rows) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(i => (i - 1 + rows) % rows) }
      else if (e.key === 'Enter') { e.preventDefault(); send() }
      else if (e.key === 'Escape') { e.preventDefault(); onSkip() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div className="xdock" role="dialog" aria-label={question}>
      <div className="dq"><div className="q">{question}</div>
        <div className="pg">
          {questions.length > 1 && <><button disabled={page === 0} onClick={() => setPage(p => p - 1)}>‹</button><b>{Math.min(page, questions.length - 1) + 1} of {questions.length}</b><button disabled={page >= questions.length - 1} onClick={() => setPage(p => p + 1)}>›</button></>}
          <button title="Keep it for later (esc)" onClick={onSkip}><Icon name="close" size={12} /></button>
        </div>
      </div>
      {c.options.map((o, i) => (
        <button key={o.id} className={`op ${i === at ? 'on' : ''} ${picked.includes(o.id) ? 'picked' : ''}`} onMouseEnter={() => setAt(i)} onClick={() => choose(i)}>
          <span className="k">{c.multiple && picked.includes(o.id) ? <Icon name="check" size={11} /> : i + 1}</span>
          <span className="t">{o.label}</span>{o.description && <span className="src">{o.description}</span>}
        </button>
      ))}
      <label className={`op own ${at === c.options.length ? 'on' : ''}`} onMouseEnter={() => setAt(c.options.length)}>
        <span className="k">{c.options.length + 1}</span>
        <input ref={ownBox} value={own} placeholder="Something else…" onChange={e => setOwn(e.target.value)}
          onFocus={() => setAt(c.options.length)} onKeyDown={e => { if (e.key === 'Enter' && own.trim()) { e.preventDefault(); onAnswer(m, [own.trim()], null) } }} />
      </label>
      <div className="df">
        <span className="hint">{c.multiple ? 'Pick any · ↵ send' : `1–${rows} or ↑↓ · esc keeps it for later`}</span>
        <span className="grow" />
        <button className="tbtn ghost" onClick={onSkip}>Skip</button>
        <button className="tbtn pri" disabled={!own.trim() && !(c.multiple ? picked.length : at < c.options.length)} onClick={send}>Send ↵</button>
      </div>
    </div>
  )
}

/* ---------- Thinking, as Notion's agent shows it ---------- */
/** Notion's agent thinking verbs: one a second, starting from a place picked by the thread, so each chat has its own rhythm. */
const VERBS = ['Brewing', 'Pondering', 'Crafting', 'Processing', 'Computing', 'Generating', 'Working', 'Exploring', 'Organizing', 'Preparing', 'Focusing', 'Discovering', 'Noodling', 'Vibing', 'Cooking']
const seedOf = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) % VERBS.length }
function Thinking({ agent, seed, step }: { agent: string; seed: string; step?: string }) {
  const [tick, setTick] = useState(0)
  useEffect(() => { if (step) return; const t = window.setInterval(() => setTick(n => n + 1), 1000); return () => window.clearInterval(t) }, [step])
  const words = step ?? VERBS[(seedOf(seed) + tick) % VERBS.length]
  return (
    <div className="xm-think" role="status" aria-live="polite">
      <Face who={agent} size="s" />
      <span className="xm-shimmer"><span className="m"><span className="c">{words}</span></span></span>
      <Squiggle />
    </div>
  )
}

/* ---------- The conversation ---------- */
export function Conversation({ agent, context, where, thread, onThread, onDropContext, filesOpen, onFiles }: {
  agent: string
  context: ChatContext | null
  where: 'panel' | 'page'
  /** The page's chip was removed (the panel stops attaching that page). */
  onDropContext?: () => void
  /** Show the chat's files instead of its messages. */
  filesOpen?: boolean
  onFiles?: (open: boolean) => void
  /** A past chat to read instead of the current one. */
  thread?: string | null
  onThread?: (t: { id: string; title: string }) => void
}) {
  const wsAll = useWS()
  const { state: ws, toast } = wsAll
  const [agentId, setAgentId] = useState<string | null | undefined>(undefined)
  const [chat, setChat] = useState<ChatState | null>(null)
  const [past, setPast] = useState<Message[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [streams, setStreams] = useState<Record<string, { turnId: string; text: string }>>({})
  const [activity, setActivity] = useState<Activity[]>([])
  const [steps, setSteps] = useState<Record<string, TurnSteps>>({})
  const [draft, setDraft] = useState('')
  // A message handed over by a button elsewhere ("Write it now" on Home): put it in the box.
  useEffect(() => {
    if (where !== 'panel') return
    const take = () => {
      const w = window as unknown as { __thingsAsk?: { agent: string; text: string; files?: File[]; send?: boolean }; __thingsDryRun?: boolean; __thingsSent?: string[] }
      const ask = w.__thingsAsk
      if (ask?.agent !== agent) return
      w.__thingsAsk = undefined
      // Files handed over (dropped on a database) are attached; `send` sends it straight away.
      if (ask.files?.length || ask.send) {
        if (w.__thingsDryRun) { (w.__thingsSent ??= []).push(`${agent}: ${ask.text} [${(ask.files ?? []).map(f => f.name).join(', ')}]`); return }
        setDraft(ask.text)
        void (async () => {
          await addFilesRef.current(ask.files ?? [])
          if (ask.send) setAutoSend(true)
        })()
        return
      }
      setDraft(ask.text)
    }
    take()
    window.addEventListener('things:ask-ready', take)
    return () => window.removeEventListener('things:ask-ready', take)
  }, [agent, where])
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([])
  const [autoSend, setAutoSend] = useState(false)
  const addFilesRef = useRef<(list: File[]) => Promise<void>>(async () => {})
  const [sending, setSending] = useState(false)
  const [mentions, setMentions] = useState<ChatContext[]>([])
  const [skipped, setSkipped] = useState<string[]>([])
  const [atQuery, setAtQuery] = useState<string | null>(null)
  const [atIndex, setAtIndex] = useState(0)
  const picks = useMentionables(atQuery ?? '')
  const box = useRef<HTMLTextAreaElement>(null)
  // The box fits its text: it grows with a long message up to about a third of the window, then scrolls,
  // and shrinks back to one line once it's sent.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    const max = Math.max(120, Math.round(window.innerHeight * 0.36))
    el.style.height = Math.min(max, el.scrollHeight) + 'px'
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
  }, [draft])
  const attached = [...(context ? [context] : []), ...mentions.filter(m => !context || m.pageId !== context.pageId || m.title !== context.title)]
  const body = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)

  useEffect(() => { setChat(null); setError(null); agentIdFor(agent).then(setAgentId, () => setError('Dee isn’t answering.')) }, [agent])
  const load = useCallback(async () => {
    if (agentId === undefined) return
    try { setChat(await plain.state(agentId)); setError(null) } catch (e) { setError(e instanceof Error ? e.message : 'Dee isn’t answering.') }
  }, [agentId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!thread) { setPast(null); return }
    plain.pastChat(thread).then(r => setPast(r.messages ?? []), () => setPast([]))
  }, [thread])

  // Live: answers as they're written, the agent's current step, and a reload when anything settles.
  const reloadSoon = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (agentId === undefined) return
    return subscribe(e => {
      if (e.type === 'refresh') { window.clearTimeout(reloadSoon.current); reloadSoon.current = window.setTimeout(() => void load(), 120) }
      if (e.type === 'activity') setActivity(e.items.filter(a => (a.agentId ?? null) === agentId && !a.background))
      if (e.type === 'delta' && (e.agentId ?? null) === agentId) {
        const id = e.streamId || `turn:${e.turnId}`
        setStreams(s => {
          if (e.done) { const { [id]: _gone, ...rest } = s; void _gone; return rest }
          if (!e.text) return s
          return { ...s, [id]: { turnId: e.turnId, text: (s[id]?.text ?? '') + e.text } }
        })
      }
    }, () => {})
  }, [agentId, load])

  const messages = past ?? chat?.messages ?? []
  const openQuestions = past ? [] : messages.filter(m => isOpenQuestion(m) && !skipped.includes(m.id))
  // A finished answer replaces its stream.
  useEffect(() => {
    const saved = new Set(messages.map(m => m.streamId).filter(Boolean) as string[])
    setStreams(s => Object.fromEntries(Object.entries(s).filter(([id]) => !saved.has(id))))
  }, [messages])

  // What each turn did, in words.
  useEffect(() => {
    // The newest turn is fetched again as its messages arrive, so its steps and pages are complete.
    const latest = [...messages].reverse().find(m => m.role === 'assistant' && m.turnId)?.turnId
    const ids = [...new Set([...messages.filter(m => m.role === 'assistant' && m.turnId && !steps[m.turnId]).map(m => m.turnId!), ...(latest ? [latest] : [])])].slice(-40)
    if (!ids.length) return
    plain.steps(ids).then(list => setSteps(s => ({ ...s, ...Object.fromEntries(list.map(t => [t.turnId, t])) })), () => {})
  }, [messages]) // eslint-disable-line react-hooks/exhaustive-deps

  // The panel scrolls its messages; on the agent page the whole page scrolls.
  const scroller = () => (where === 'panel' ? body.current : (body.current?.closest('.scroll') as HTMLElement | null))
  useEffect(() => {
    const el = scroller()
    if (el && nearBottom.current && (messages.length || Object.keys(streams).length)) el.scrollTop = el.scrollHeight
  }, [messages.length, streams, activity.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller()
    if (!el) return
    const on = () => { nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120 }
    el.addEventListener('scroll', on)
    return () => el.removeEventListener('scroll', on)
  }, [chat !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  const working = !past && (activity.length > 0 || Object.keys(streams).length > 0 || sending || (chat?.turns ?? []).some(t => ['queued', 'running', 'waiting'].includes(t.status)))

  const send = async (text: string, extra: Partial<Parameters<typeof plain.send>[0]> = {}) => {
    if (!chat || agentId === undefined) return false
    setSending(true)
    nearBottom.current = true
    try {
      const answer = Boolean(extra.questionAnswer || extra.approvalAnswer)
      await plain.send({ agentId, threadId: chat.threadId, chatClearedAt: chat.chatClearedAt, text: answer ? text : framed(text, attached), displayText: answer || !attached.length ? undefined : text, ...extra })
      if (!answer) setMentions([])
      await load()
      return true
    } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t send that.'); return false } finally { setSending(false) }
  }
  /** "@re" before the caret opens the menu; picking turns it into a chip. */
  const typed = (value: string, caret: number) => {
    setDraft(value)
    const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret))
    setAtQuery(m ? m[1] : null); setAtIndex(0)
  }
  const choose = (p: Pick) => {
    const el = box.current, caret = el?.selectionStart ?? draft.length
    const before = draft.slice(0, caret).replace(/@[^\s@]*$/, ''), after = draft.slice(caret)
    setDraft((before + after).replace(/\s{2,}/g, ' '))
    setMentions(ms => (ms.some(x => x.kind === p.kind && (x.pageId ?? x.title) === (p.pageId ?? p.title)) ? ms : [...ms, { title: p.title, icon: p.kind === 'agent' ? '@' : p.icon, kind: p.kind, pageId: p.pageId }]))
    setAtQuery(null)
    requestAnimationFrame(() => el?.focus())
  }
  const submit = async () => {
    const text = draft.trim()
    if (!text && !files.length) return
    const ids = files.map(f => f.id)
    setDraft(''); setFiles([])
    markOnboarding(wsAll, 'talked')
    if (!(await send(text, { attachmentIds: ids }))) { setDraft(text) }
  }
  const addFiles = async (list: File[]) => {
    for (const f of list) {
      try { const a = await plain.upload(f); setFiles(x => [...x, { id: a.id, name: f.name }]) } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t attach that.') }
    }
  }
  addFilesRef.current = addFiles
  // A message handed over with `send` goes once the chat has loaded (and its files are attached).
  useEffect(() => {
    if (!autoSend || !chat || agentId === undefined || sending) return
    setAutoSend(false)
    void submit()
  }, [autoSend, chat, agentId, sending]) // eslint-disable-line react-hooks/exhaustive-deps
  const attach = () => {
    const input = document.createElement('input')
    input.type = 'file'; input.multiple = true
    input.onchange = () => void addFiles(Array.from(input.files ?? []))
    input.click()
  }
  // Files dropped or pasted into the composer are attached (WebKit would otherwise type their path).
  const [dropping, setDropping] = useState(false)
  const dropProps = {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } },
    onDragLeave: () => setDropping(false),
    onDrop: (e: React.DragEvent) => { setDropping(false); const fs = Array.from(e.dataTransfer.files); if (fs.length) { e.preventDefault(); void addFiles(fs) } },
  }

  // To-dos an agent made while answering show under that answer, live.
  const tasksFor = useMemo(() => {
    const turns = chat?.turns ?? []
    const mine = ws.tasks.filter(t => t.type === 'to-do' && t.agent && (t.agent === agent || (agent === 'Work' && personaOf(t.agent) === 'Work')))
    const map = new Map<string, Task[]>()
    for (const turn of turns) {
      const a = new Date(turn.createdAt).getTime(), b = turn.finishedAt ? new Date(turn.finishedAt).getTime() + 15_000 : Date.now()
      const ts = mine.filter(t => { const c = new Date(t.created).getTime(); return c >= a && c <= b })
      if (ts.length) map.set(turn.id, ts)
    }
    return map
  }, [chat?.turns, ws.tasks, agent])

  useEffect(() => {
    if (!onThread || past) return
    const first = messages.find(m => m.role === 'user' && !echoed(m) && !m.cardAnswer && !m.cardChoice)
    const title = (first ? chatTitle(shownText(first)).slice(0, 60) : '') || 'New chat'
    if (chat) onThread({ id: chat.threadId, title })
  }, [chat?.threadId, messages.length]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !chat) return <div className="xm-empty"><p className="muted">{error}</p><button className="tbtn" onClick={() => void load()}>Retry</button></div>
  if (!chat && !past) return <div className="xm-loading"><span className="xspin" /></div>

  const lastIndexOfTurn = new Map<string, number>()
  messages.forEach((m, i) => { if (m.role === 'assistant' && m.turnId) lastIndexOfTurn.set(m.turnId, i) })
  const starts: Record<string, string[]> = {
    [PERSONAS[0]]: ['Plan the rest of my day', 'What’s on today?', 'Remind me to call Henry tomorrow'],
    Work: ['What’s going on across my projects?', 'What’s waiting on me at work?', 'Get Claude Code to fix the bug on…'],
    School: ['How much revision is left before my exams?', 'Plan this week’s study', 'What did the class chat say today?'],
    Career: ['What applications are waiting on a reply?', 'What’s next for my internship?', 'Draft a follow-up email'],
  }
  const live = Object.entries(streams)

  return (
    <div className={`xconv xconv-${where}`}>
      {filesOpen && <FilesView messages={messages} agent={agent} onClose={() => onFiles?.(false)} />}
      <div className="xmsgs" ref={body} hidden={filesOpen}>
        {!messages.length && !live.length ? (
          <div className="xm-empty">
            {where === 'panel' && <><Face who={agent} size="l" /><h3>{agent}</h3><p>{PERSONA_ROLE[agent] ?? ''}</p></>}
            <p className="xm-first">No messages yet. Pick a starter or type below: {agent} can read your to-dos, pages and calendar, and add to them.</p>
            <div className="xm-starts">{(starts[agent] ?? []).map(s => <button key={s} onClick={() => setDraft(s.endsWith('…') ? s.slice(0, -1) : s)}><Icon name="chev" size={12} /> {s}</button>)}</div>
          </div>
        ) : messages.map((m, i) => {
          const mine = m.role === 'user' && !echoed(m)
          if (mine) {
            if (m.cardAnswer || m.cardChoice) return null
            const sentWith = sentContexts(m)
            return (
              <div key={m.id} className="xm-youwrap">
                {sentWith.length > 0 && <div className="xm-sentctx">{sentWith.map((c, j) => <span key={j} className="xc-chip"><IconGlyph icon={c.icon} size={14} /> <b>{c.title}</b></span>)}</div>}
                <div className="xm-you">
                <Said text={shownText(m)} />
                {m.attachments?.length ? <MessageFiles files={filesOf(m)} /> : null}
                </div>
              </div>
            )
          }
          if (echoed(m)) {
            const after = i > 0 && echoed(messages[i - 1])
            return (
              <div key={m.id} className="xm-ag">
                {!after && <div className="xm-by"><Face who={agent} size="s" /> {agent}<span className="t">{when(m.createdAt)}</span></div>}
                <Text text={m.text.replace(ECHO, '')} />
              </div>
            )
          }
          const warn = /^⚠\uFE0F?\s*/.test(m.text) && !m.answerChoices && !m.approval
          const first = i === 0 || messages[i - 1].role !== 'assistant' || messages[i - 1].turnId !== m.turnId
          const lastOfTurn = m.turnId ? lastIndexOfTurn.get(m.turnId) === i : true
          return (
            <div key={m.id} className="xm-ag">
              {first && <div className="xm-by"><Face who={agent} size="s" /> {agent}<span className="t">{when(m.createdAt)}</span></div>}
              {first && m.turnId && <Steps steps={steps[m.turnId]} />}
              {m.text && (warn
                ? <div className="xm-warn"><span>{m.text.replace(/^⚠\uFE0F?\s*/, '')}</span></div>
                : <Text text={m.text} onPrompt={past ? undefined : t => void send(t)} />)}
              <MessageFiles files={filesOf(m)} />
              {m.answerChoices && !past && (isOpenQuestion(m) ? <div className="xm-waiting"><i />Waiting for you</div> : <Question m={m} onAnswer={() => {}} />)}
              {m.approval && !past && <ApprovalCard m={m} onAnswer={(approved, label) => void send(label, { replyToMessageId: m.id, approvalAnswer: { approvalId: m.approval!.id, approved } })} />}
              {lastOfTurn && m.turnId && <Opened sites={steps[m.turnId]?.opened} />}
              {lastOfTurn && m.turnId && <ResultCard tasks={tasksFor.get(m.turnId) ?? []} worked={workedIn(steps[m.turnId])} />}
            </div>
          )
        })}
        {live.map(([id, s]) => (
          <div key={id} className="xm-ag">
            <div className="xm-by"><Face who={agent} size="s" /> {agent}<span className="t">now</span></div>
            <Text text={s.text} />
          </div>
        ))}
        {working && !live.length && (
          <div className="xm-ag">
            <Thinking agent={agent} seed={chat?.threadId ?? agent} step={activity[0]?.step ?? activity[0]?.title ?? (activity[0]?.doing === 'queued' ? 'Waiting its turn' : undefined)} />
          </div>
        )}
      </div>
      {!past && (
        <div className={where === 'page' ? 'xcp-foot' : 'xc-foot'}>
          {files.length > 0 && <div className="xc-ctx">{files.map(f => <span key={f.id} className="xc-chip">📎 <b>{f.name}</b><span className="x" onClick={() => setFiles(x => x.filter(y => y.id !== f.id))}><Icon name="close" size={10} /></span></span>)}</div>}
          {openQuestions.length > 0 ? (
            <DockedQuestion questions={openQuestions} onSkip={() => setSkipped(s => [...s, ...openQuestions.map(q => q.id)])}
              onAnswer={(q, labels, ids) => void send(labels.join(', '), { replyToMessageId: q.id, questionAnswer: ids ? { choiceIds: ids } : { custom: true } })} />
          ) : <>
          {skipped.some(id => messages.some(q => q.id === id && isOpenQuestion(q))) && (
            <button className="xdock-back" onClick={() => setSkipped([])}><i />{agent} is waiting on {skipped.filter(id => messages.some(q => q.id === id && isOpenQuestion(q))).length === 1 ? 'a question' : 'questions'} · Answer</button>
          )}
          <div className={`xcomp ${draft.trim() || files.length ? 'has' : ''} ${dropping ? 'dropping' : ''}`} {...dropProps}>
            {atQuery !== null && <MentionMenu items={picks} at={Math.min(atIndex, picks.length - 1)} choose={choose} />}
            {attached.length > 0 && (
              <div className="cr">
                {attached.map((c, i) => (
                  <span key={(c.pageId ?? c.title) + i} className="xc-chip" title={c.kind === 'agent' ? `Brings ${c.title} in` : 'The agent can see this'}>
                    {c.kind === 'agent' ? <Face who={c.title} size="s" /> : <IconGlyph icon={c.icon} size={14} />} <b>{c.title}</b>
                    <span className="x" title="Remove" onClick={() => (context && i === 0 ? onDropContext?.() : setMentions(ms => ms.filter(x => x !== c)))}><Icon name="close" size={10} /></span>
                  </span>
                ))}
              </div>
            )}
            <textarea ref={box} rows={1} value={draft} placeholder={`Ask ${agent}…`}
              onPaste={e => { const fs = Array.from(e.clipboardData.files); if (fs.length) { e.preventDefault(); void addFiles(fs) } }}
              onChange={e => typed(e.target.value, e.target.selectionStart)}
              onKeyDown={e => {
                if (atQuery !== null && picks.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setAtIndex(i => (i + 1) % picks.length); return }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setAtIndex(i => (i - 1 + picks.length) % picks.length); return }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(picks[Math.min(atIndex, picks.length - 1)]); return }
                }
                if (e.key === 'Escape' && atQuery !== null) { e.preventDefault(); setAtQuery(null); return }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
              }} />
            <div className="row">
              <button className="tb" title="Attach a file" onClick={attach}><Icon name="plus" size={15} /></button>
              <button className="tb at" title="Mention a project, page, to-do or agent" onClick={() => { const el = box.current; const v = draft + (draft && !draft.endsWith(' ') ? ' @' : '@'); setDraft(v); setAtQuery(''); requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(v.length, v.length) }) }}>@</button>
              <ModelPicker />
              <span className="grow" />
              {working && !draft.trim()
                ? <button className="go stop" title="Stop" onClick={() => void plain.stop(agentId ?? null).then(load)}><span className="sq" /></button>
                : <button className="go" title="Send (Enter)" onClick={() => void submit()}><Icon name="up" size={14} /></button>}
            </div>
          </div>
          </>}
        </div>
      )}
    </div>
  )
}

/** The agent's chats, newest first: the current one and the ones before it. */
export function useChats(agent: string) {
  const [list, setList] = useState<ChatSummary[]>([])
  useEffect(() => {
    let alive = true
    Promise.all([agentIdFor(agent), plain.chats()]).then(([id, chats]) => { if (alive) setList(chats.filter(c => (c.agentId ?? null) === id).sort((a, b) => b.lastAt.localeCompare(a.lastAt))) }, () => {})
    return () => { alive = false }
  }, [agent])
  return list
}
export const newChat = (agent: string) => agentIdFor(agent).then(id => plain.newChat(id))
