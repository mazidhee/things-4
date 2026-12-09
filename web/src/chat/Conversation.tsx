import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useWS } from '../lib/context'
import { isEngine, PERSONA_ROLE, personaOf } from '../lib/agents'
import type { Task } from '../lib/types'
import { Face } from '../components/Face'
import { Icon } from '../components/Icon'
import { plain, stepWords, subscribe, type Activity, type ChatState, type ChatSummary, type Message, type TurnStep, type TurnSteps } from './plain'
import { Block, pieces } from './blocks'
import './chat.css'

export type ChatContext = { title: string; icon?: string; pageId?: string; kind?: string }

/* ---------- Which Plain agent a persona is ---------- */
let agentIds: Promise<Map<string, string>> | null = null
function agentIdFor(persona: string): Promise<string | null> {
  if (persona === 'Plain') return Promise.resolve(null)
  agentIds ??= plain.agents().then(list => new Map(list.map(a => [a.name.toLowerCase(), a.id]))).catch(e => { agentIds = null; throw e })
  return agentIds.then(m => m.get(persona.toLowerCase()) ?? null)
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
const framed = (text: string, c: ChatContext | null) =>
  c ? `[In Things 4, looking at: ${c.icon ? c.icon + ' ' : ''}${c.title}${c.kind || c.pageId ? ` (${[c.kind, c.pageId].filter(Boolean).join(' ')})` : ''}]\n${text}` : text
/** What the owner sees of their own message: never the context line Things added. */
const shownText = (m: Message) => m.displayText ?? m.text.replace(/^\[In Things 4, looking at: [^\]]*\]\n/, '')
/** Older Plain relayed its own words back into the chat as the owner's ("Wren: …", "Plain: …"); they're the agent's. */
const ECHO = /^(?:Wren|Plain):\s+/
const echoed = (m: Message) => m.role === 'user' && ECHO.test(m.text)
/** The chat's title: the owner's first real message. */
export const chatTitle = (t: string) => t.replace(ECHO, '').replace(/^\[In Things 4, looking at: [^\]]*\]\s*/, '').split('\n')[0].trim()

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
      <button className="xm-tool" onClick={() => setOpen(!open)}>
        <span className="i"><Icon name="bolt" size={13} /></span>
        <span className="xm-tool-t">{words.slice(0, 3).join(' · ')}{words.length > 3 ? ` · ${words.length - 3} more` : ''}{steps.ms ? ` · ${(steps.ms / 1000).toFixed(1)}s` : ''}</span>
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

/* ---------- The conversation ---------- */
export function Conversation({ agent, context, where, thread, onThread }: {
  agent: string
  context: ChatContext | null
  where: 'panel' | 'page'
  /** A past chat to read instead of the current one. */
  thread?: string | null
  onThread?: (t: { id: string; title: string }) => void
}) {
  const { state: ws, toast } = useWS()
  const [agentId, setAgentId] = useState<string | null | undefined>(undefined)
  const [chat, setChat] = useState<ChatState | null>(null)
  const [past, setPast] = useState<Message[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [streams, setStreams] = useState<Record<string, { turnId: string; text: string }>>({})
  const [activity, setActivity] = useState<Activity[]>([])
  const [steps, setSteps] = useState<Record<string, TurnSteps>>({})
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([])
  const [sending, setSending] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)

  useEffect(() => { setChat(null); setError(null); agentIdFor(agent).then(setAgentId, () => setError('Plain isn’t answering.')) }, [agent])
  const load = useCallback(async () => {
    if (agentId === undefined) return
    try { setChat(await plain.state(agentId)); setError(null) } catch (e) { setError(e instanceof Error ? e.message : 'Plain isn’t answering.') }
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
  // A finished answer replaces its stream.
  useEffect(() => {
    const saved = new Set(messages.map(m => m.streamId).filter(Boolean) as string[])
    setStreams(s => Object.fromEntries(Object.entries(s).filter(([id]) => !saved.has(id))))
  }, [messages])

  // What each turn did, in words.
  useEffect(() => {
    const ids = [...new Set(messages.filter(m => m.role === 'assistant' && m.turnId && !steps[m.turnId]).map(m => m.turnId!))].slice(-40)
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
      await plain.send({ agentId, threadId: chat.threadId, chatClearedAt: chat.chatClearedAt, text: answer ? text : framed(text, context), displayText: answer || !context ? undefined : text, ...extra })
      await load()
      return true
    } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t send that.'); return false } finally { setSending(false) }
  }
  const submit = async () => {
    const text = draft.trim()
    if (!text && !files.length) return
    const ids = files.map(f => f.id)
    setDraft(''); setFiles([])
    if (!(await send(text, { attachmentIds: ids }))) { setDraft(text) }
  }
  const attach = () => {
    const input = document.createElement('input')
    input.type = 'file'; input.multiple = true
    input.onchange = async () => {
      for (const f of Array.from(input.files ?? [])) {
        try { const a = await plain.upload(f); setFiles(x => [...x, { id: a.id, name: f.name }]) } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t attach that.') }
      }
    }
    input.click()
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
    Plain: ['Plan the rest of my day', 'What’s on today?', 'Remind me to call Henry tomorrow'],
    Work: ['What’s going on across my projects?', 'What’s waiting on me at work?', 'Get Claude Code to fix the bug on…'],
    School: ['How much revision is left before my exams?', 'Plan this week’s study', 'What did the class chat say today?'],
    Career: ['What applications are waiting on a reply?', 'What’s next for my internship?', 'Draft a follow-up email'],
  }
  const live = Object.entries(streams)

  return (
    <div className={`xconv xconv-${where}`}>
      <div className="xmsgs" ref={body}>
        {!messages.length && !live.length ? (
          <div className="xm-empty">
            {where === 'panel' && <><Face who={agent} size="l" /><h3>{agent}</h3><p>{PERSONA_ROLE[agent] ?? ''}</p></>}
            <div className="xm-starts">{(starts[agent] ?? []).map(s => <button key={s} onClick={() => setDraft(s.endsWith('…') ? s.slice(0, -1) : s)}><Icon name="chev" size={12} /> {s}</button>)}</div>
          </div>
        ) : messages.map((m, i) => {
          const mine = m.role === 'user' && !echoed(m)
          if (mine) {
            if (m.cardAnswer || m.cardChoice) return null
            return (
              <div key={m.id} className="xm-you">
                <Said text={shownText(m)} />
                {m.attachments?.length ? <div className="xm-files">{m.attachments.map(a => <span key={a.id} className="xc-chip">📎 <b>{a.name ?? 'File'}</b></span>)}</div> : null}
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
              {m.answerChoices && !past && <Question m={m} onAnswer={(labels, ids) => void send(labels.join(', '), { replyToMessageId: m.id, questionAnswer: ids ? { choiceIds: ids } : { custom: true } })} />}
              {m.approval && !past && <ApprovalCard m={m} onAnswer={(approved, label) => void send(label, { replyToMessageId: m.id, approvalAnswer: { approvalId: m.approval!.id, approved } })} />}
              {lastOfTurn && m.turnId && (tasksFor.get(m.turnId) ?? []).map(t => <TaskCard key={t.id} task={t} />)}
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
            <div className="xm-tool live"><span className="xspin" /><span>{activity[0]?.step ?? activity[0]?.title ?? (activity[0]?.doing === 'queued' ? 'Waiting its turn…' : 'Thinking…')}</span></div>
          </div>
        )}
      </div>
      {!past && (
        <div className={where === 'page' ? 'xcp-foot' : 'xc-foot'}>
          {files.length > 0 && <div className="xc-ctx">{files.map(f => <span key={f.id} className="xc-chip">📎 <b>{f.name}</b><span className="x" onClick={() => setFiles(x => x.filter(y => y.id !== f.id))}><Icon name="close" size={10} /></span></span>)}</div>}
          <div className={`xcomp ${draft.trim() || files.length ? 'has' : ''}`}>
            <textarea rows={1} value={draft} placeholder={agent === 'Plain' ? 'Ask Plain, or tell it what to do…' : `Message ${agent}…`}
              onChange={e => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(160, e.target.scrollHeight) + 'px' }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() } }} />
            <div className="row">
              <button className="tb" title="Attach a file" onClick={attach}><Icon name="plus" size={15} /></button>
              <span className="grow" />
              <span className="to">{agent === 'Work' ? 'Hands coding to project sessions' : ''}</span>
              {working && !draft.trim()
                ? <button className="go stop" title="Stop" onClick={() => void plain.stop(agentId ?? null).then(load)}><span className="sq" /></button>
                : <button className="go" title="Send (Enter)" onClick={() => void submit()}><Icon name="up" size={14} /></button>}
            </div>
          </div>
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
