import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import type { Task } from '../lib/types'

export type CodeSession = { repo: string; title: string; state: 'idle' | 'working'; tty?: string }

const norm = (p: string) => p.replace(/^~(?=\/)/, '').replace(/\/+$/, '').toLowerCase()
export const sameRepo = (a: string, b: string) => norm(a).endsWith(norm(b)) || norm(b).endsWith(norm(a))

/** Claude Code sessions open in Ghostty (through Plain), refreshed while you look. */
export function useCodeSessions(active: boolean) {
  const [sessions, setSessions] = useState<CodeSession[] | null>(null)
  useEffect(() => {
    if (!active) return
    let live = true
    const load = () => api<CodeSession[] | { sessions: CodeSession[] }>('GET', '/plain/api/code-sessions').then(s => { if (live) setSessions(Array.isArray(s) ? s : s?.sessions ?? []) }).catch(() => { if (live) setSessions(null) })
    load()
    const t = setInterval(load, 10_000)
    return () => { live = false; clearInterval(t) }
  }, [active])
  return sessions
}

/** Shows exactly what will be typed into Claude Code, and where, before anything is sent. */
export function SendToCodeModal({ task, repo, onClose }: { task: Task; repo: string; onClose: () => void }) {
  const { refresh, toast } = useWS()
  const [text, setText] = useState(() => [
    task.title,
    task.notes.trim(),
    task.checklist.length ? 'Steps:\n' + task.checklist.map(c => `- [${c.completed ? 'x' : ' '}] ${c.title}`).join('\n') : '',
    `This is Things 4 to-do ${task.id}. Use the things4 MCP tools: start_task when you begin, comment_on_task with kind question if you need me, finish_task with a summary when done.`
  ].filter(Boolean).join('\n\n'))
  const [sending, setSending] = useState(false)
  const send = async () => {
    setSending(true)
    try {
      const r = await api<{ result: string; tty?: string; message?: string }>('POST', '/plain/api/code-sessions/send', { repo, text, name: task.project?.title ?? task.title, taskId: task.id })
      const how = r.result === 'sent' ? 'typed into the Claude Code session' : r.result === 'queued' ? 'queued until Claude Code is free' : 'opened a new Claude Code tab'
      await api('POST', `/tasks/${task.id}/comments`, { text: `Sent to Claude Code in ${repo}: ${how}.`, 'from-user': true })
      await api('PATCH', `/tasks/${task.id}`, { agent: 'Claude Code', state: 'in-progress' })
      refresh(); toast(`Sent to Claude Code (${r.result})`); onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t reach Claude Code'); setSending(false)
    }
  }
  return (
    <div className="tveil on" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="tmodal sm" style={{ padding: 0 }}>
        <div className="tmh" style={{ padding: '14px 18px 4px' }}><h2 style={{ margin: 0, fontSize: 16 }}>Send to Claude Code</h2></div>
        <div style={{ padding: '4px 18px 0', fontSize: 13, color: 'var(--fg2)' }}>
          In <b style={{ color: 'var(--fg)' }}>{repo}</b>. Plain types this into that folder’s Claude Code tab only if Claude Code is waiting there; otherwise it queues it or opens a new tab. It never types into a plain terminal.
        </div>
        <textarea value={text} onChange={e => setText(e.target.value)} spellCheck={false}
          style={{ margin: '10px 18px', width: 'calc(100% - 36px)', height: 220, font: '13px/1.5 var(--mono)', padding: 10, borderRadius: 6, border: '1px solid var(--line2)', background: 'var(--hover)', color: 'inherit', resize: 'vertical' }} />
        <div className="tbtns" style={{ padding: '0 18px 16px', justifyContent: 'flex-end' }}>
          <button className="tbtn" onClick={onClose}>Cancel</button>
          <button className="tbtn pri" disabled={sending || !text.trim()} onClick={send}>{sending ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </div>
  )
}
