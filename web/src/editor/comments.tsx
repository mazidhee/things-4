import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useBlockNoteEditor, useComponentsContext } from '@blocknote/react'
import { Face } from '../components/Face'
import { PERSONAS } from '../lib/agents'
import { ago } from '../lib/dates'
import { threadStore, type Thread } from './threads'

// Comments on highlighted text, as in Notion: select text → Comment → a thread anchored to it.

type Ed = { prosemirrorView: EditorView; getSelectedText: () => string; addStyles: (s: Record<string, unknown>) => void; isEditable: boolean }

/** Where a thread's highlight is in the document. */
function ranges(view: EditorView, id: string) {
  const out: [number, number][] = []
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.marks.some(m => m.type.name === 'comment' && m.attrs.stringValue === id)) out.push([pos, pos + node.nodeSize])
  })
  return out
}

export function removeHighlight(editor: Ed, id: string) {
  const view = editor.prosemirrorView
  const type = view.state.schema.marks.comment
  if (!type) return
  let tr = view.state.tr
  for (const [a, b] of ranges(view, id)) tr = tr.removeMark(a, b, type.create({ stringValue: id }))
  if (tr.docChanged) view.dispatch(tr)
}

/** Threads an agent started with a quote get their highlight on the first place that text appears. */
export function anchorThreads(editor: Ed) {
  const view = editor.prosemirrorView
  const type = view.state.schema.marks.comment
  if (!type) return
  let tr = view.state.tr
  for (const t of threadStore.all()) {
    if (t.resolved || !t.quote.trim() || ranges(view, t.id).length) continue
    let hit: [number, number] | null = null
    tr.doc.descendants((node, pos) => {
      if (hit) return false
      if (!node.isTextblock) return true
      let text = ''; const map: number[] = []
      node.forEach((child, offset) => {
        if (child.isText) { for (let i = 0; i < child.text!.length; i++) map.push(pos + 1 + offset + i); text += child.text }
        else { text += '￼'; map.push(-1) }
      })
      const k = text.indexOf(t.quote.trim())
      if (k >= 0) hit = [map[k], map[k + t.quote.trim().length - 1] + 1]
      return false
    })
    if (hit) tr = tr.addMark(hit[0], hit[1], type.create({ stringValue: t.id }))
  }
  if (tr.docChanged) view.dispatch(tr)
}

/** Formatting toolbar: Comment on the selected text. */
export function CommentButton() {
  const editor = useBlockNoteEditor() as unknown as Ed
  const C = useComponentsContext()!
  if (!editor.isEditable || !threadStore.page()) return null
  return (
    <C.FormattingToolbar.Button className="bn-button xcomment-btn" label="Comment" mainTooltip="Comment" secondaryTooltip="⌘⇧M"
      icon={<CommentIcon />} onClick={() => startThread(editor)}>Comment</C.FormattingToolbar.Button>
  )
}

export function startThread(editor: Ed) {
  const { from, to } = editor.prosemirrorView.state.selection
  const quote = editor.prosemirrorView.state.doc.textBetween(from, to, ' ', ' ').trim()
  if (!quote) return
  const id = 'c-' + crypto.randomUUID()
  editor.addStyles({ comment: id })
  const view = editor.prosemirrorView
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.selection.to)))
  pending.set(id, quote)
  threadStore.setActive(id)
}
const pending = new Map<string, string>()

export function CommentIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M4 4.5h12a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H9l-3.5 3v-3H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z" strokeLinejoin="round" /></svg>
}

function useThreads() {
  useSyncExternalStore(threadStore.subscribe, () => threadStore.version)
  return threadStore.all()
}

function who(author?: string) { return author && author !== 'You' ? author : 'You' }

function ThreadView({ t, quote, onSent, compact }: { t?: Thread; quote: string; onSent?: () => void; compact?: boolean }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (!compact) box.current?.focus() }, [compact])
  const id = t?.id ?? threadStore.active
  const send = async () => {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    try { await threadStore.add(id, body, t ? undefined : quote); setText(''); pending.delete(id); onSent?.() } finally { setBusy(false) }
  }
  return (
    <div className={`xthread ${t?.resolved ? 'resolved' : ''}`}>
      <div className="xthread-q"><span>{quote}</span></div>
      {t?.comments.map(c => (
        <div key={c.id} className="xthread-c">
          <div className="xthread-h">
            {PERSONAS.includes(who(c.author)) ? <Face who={who(c.author)} size="s" /> : <span className="xthread-av">{who(c.author).slice(0, 1)}</span>}
            <b>{who(c.author)}</b><span className="when">{ago(c.created)}</span>
            {!compact && <button className="x" title="Delete comment" onClick={() => threadStore.removeComment(t.id, c.id)}>×</button>}
          </div>
          <div className="xthread-b">{c.body}</div>
        </div>
      ))}
      {!compact && !t?.resolved && (
        <div className="xthread-new">
          <textarea ref={box} rows={1} value={text} placeholder={t?.comments.length ? 'Reply…' : 'Add a comment…'}
            onChange={e => { setText(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px' }}
            onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } if (e.key === 'Escape') threadStore.setActive('') }} />
          <button className="send" disabled={!text.trim() || busy} onClick={send} title="Send (↩)">↑</button>
        </div>
      )}
    </div>
  )
}

/** Highlights for open threads (and the one being written), as CSS: the marks themselves are static. */
export function ThreadStyles() {
  useThreads()
  const lit = [...threadStore.all().filter(t => !t.resolved).map(t => t.id), ...pending.keys()]
  if (!lit.length) return null
  const sel = (ids: string[], extra = '') => ids.map(id => `.page-editor .xcmark[data-thread="${CSS.escape(id)}"]${extra}`).join(',')
  const active = threadStore.active && lit.includes(threadStore.active) ? [threadStore.active] : []
  return <style>{`${sel(lit)}{background:var(--xcm);border-bottom:2px solid var(--xcm-line);cursor:pointer}
${sel(lit, ':hover')}${active.length ? ',' + sel(active) : ''}{background:var(--xcm-on)}`}</style>
}

/** The open thread, floating under its highlight. */
export function ThreadPopover({ editor }: { editor: Ed }) {
  useThreads()
  const id = threadStore.active
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const t = id ? threadStore.get(id) : undefined
  const quote = t?.quote ?? pending.get(id) ?? ''

  const close = () => {
    // A thread you started but never wrote in leaves no highlight behind.
    if (id && !threadStore.get(id)) { removeHighlight(editor, id); pending.delete(id) }
    threadStore.setActive('')
  }

  useLayoutEffect(() => {
    if (!id) { setPos(null); return }
    const place = () => {
      const marks = [...document.querySelectorAll<HTMLElement>(`.page-editor [data-thread="${id}"]`)]
      const r = marks[marks.length - 1]?.getBoundingClientRect()
      if (!r) return
      const w = ref.current?.offsetWidth ?? 360, h = ref.current?.offsetHeight ?? 160
      let top = r.bottom + 6
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6)
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 12)), top })
    }
    place()
    const scroller = document.getElementById('scroll')
    scroller?.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => { scroller?.removeEventListener('scroll', place); window.removeEventListener('resize', place) }
  }, [id, t?.comments.length])

  useEffect(() => {
    if (!id) return
    const down = (e: MouseEvent) => {
      const el = e.target as HTMLElement
      if (ref.current?.contains(el) || el.closest(`[data-thread="${id}"]`)) return
      close()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  })

  if (!id || (!t && !pending.has(id))) return null
  return createPortal(
    <div ref={ref} className="xthread-pop" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
      {t && (
        <div className="xthread-tools">
          <span className="lbl">{t.resolved ? 'Resolved' : `${t.comments.length} comment${t.comments.length === 1 ? '' : 's'}`}</span>
          <button title={t.resolved ? 'Re-open' : 'Resolve'} onClick={async () => { await threadStore.resolve(t.id, !t.resolved); if (!t.resolved) threadStore.setActive('') }}>
            {t.resolved ? '↺ Re-open' : '✓ Resolve'}</button>
          <button title="Delete thread" onClick={async () => { removeHighlight(editor, t.id); await threadStore.remove(t.id); threadStore.setActive('') }}>🗑</button>
        </div>
      )}
      <ThreadView key={id} t={t} quote={quote} />
    </div>,
    document.body
  )
}

/** "💬 2" by the page's edit line: every thread, open ones first; click to go to it. */
export function CommentsSummary() {
  const all = useThreads()
  const [open, setOpen] = useState<HTMLElement | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !open.contains(e.target as Node)) setOpen(null) }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [open])
  if (!all.length) return null
  const openOnes = all.filter(t => !t.resolved), resolved = all.filter(t => t.resolved)
  const go = (t: Thread) => {
    setOpen(null)
    const el = document.querySelector<HTMLElement>(`.page-editor [data-thread="${t.id}"]`)
    if (t.resolved) void threadStore.resolve(t.id, false)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    window.setTimeout(() => threadStore.setActive(t.id), el ? 350 : 0)
  }
  const r = open?.getBoundingClientRect()
  return (
    <>
      <button className="xcomments-sum" title="Comments on this page" onClick={e => setOpen(open ? null : e.currentTarget)}>
        <CommentIcon size={14} /> {openOnes.length ? `${openOnes.length} open comment${openOnes.length === 1 ? '' : 's'}` : 'All comments resolved'}
      </button>
      {open && r && createPortal(
        <div ref={ref} className="xthread-pop xcomments-list" style={{ left: Math.max(8, Math.min(r.left, window.innerWidth - 380)), top: r.bottom + 6 }}>
          <div className="xthread-tools"><span className="lbl">Comments</span>
            {resolved.length > 0 && <button onClick={() => setShowResolved(s => !s)}>{showResolved ? 'Hide resolved' : `Show resolved (${resolved.length})`}</button>}</div>
          {openOnes.length === 0 && !showResolved && <div className="xcomments-none">No open comments.</div>}
          {[...openOnes, ...(showResolved ? resolved : [])].map(t => (
            <button key={t.id} className="xcomments-item" onClick={() => go(t)}><ThreadView t={t} quote={t.quote} compact /></button>
          ))}
        </div>, document.body)}
    </>
  )
}

export const isOpenThread = (id: string) => { const t = threadStore.get(id); return !!t && !t.resolved }
