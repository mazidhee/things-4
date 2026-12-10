import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { defaultProps } from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec, createReactStyleSpec } from '@blocknote/react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { IconGlyph, IconPicker } from '../components/IconPicker'
import { editorEnv, pageById } from './env'

// Things 4's own blocks for the page editor: callouts, columns, equations, a table of contents,
// links to pages, and the highlight that anchors a comment. Notion-style, in BlockNote's schema.

/* ---------- Links to pages (inline) ---------- */

function usePages() {
  // Re-render when the workspace's pages change (titles, icons): the editor sets them.
  return useSyncExternalStore(pagesStore.subscribe, () => pagesStore.version)
}
const pageListeners = new Set<() => void>()
export const pagesStore = {
  version: 0,
  subscribe(fn: () => void) { pageListeners.add(fn); return () => { pageListeners.delete(fn) } },
  changed() { pagesStore.version++; pageListeners.forEach(f => f()) }
}

function PageLinkView({ id }: { id: string }) {
  usePages()
  const p = pageById(id)
  if (!p) return <span className="xplink gone" title="This page was moved to Trash">📄 <span className="t">Deleted page</span></span>
  return (
    <span className="xplink" title={`Open ${p.title || 'Untitled'}`} onMouseDown={e => e.preventDefault()}
      onClick={e => { e.preventDefault(); e.stopPropagation(); editorEnv.nav('page:' + id) }}>
      <span className="ic">{p.icon ? <IconGlyph icon={p.icon} size={15} /> : <PageGlyph />}</span><span className="t">{p.title || 'Untitled'}</span>
    </span>
  )
}

export function PageGlyph() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden><path d="M4 1.75h5.2L12.5 5v9.25H4z" strokeLinejoin="round" /><path d="M9 1.9V5.2h3.3" strokeLinejoin="round" /></svg>
}

export const PageLinkInline = createReactInlineContentSpec(
  { type: 'pageLink', propSchema: { pageId: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => <PageLinkView id={inlineContent.props.pageId} />,
    toExternalHTML: ({ inlineContent }) => {
      const p = pageById(inlineContent.props.pageId)
      return <a href={`things4:///show?page=${inlineContent.props.pageId}`}>{p?.title || 'Untitled'}</a>
    }
  }
)

/* ---------- Equations ---------- */

function tex(latex: string, display: boolean) {
  try { return katex.renderToString(latex, { throwOnError: false, displayMode: display, output: 'html' }) }
  catch { return '' }
}

/** The small source box under an equation (block) or floating by it (inline). */
function EquationSource({ value, onChange, onDone, block, anchor }: { value: string; onChange: (v: string) => void; onDone: () => void; block?: boolean; anchor?: HTMLElement | null }) {
  const [v, setV] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  useEffect(() => {
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node) && !anchor?.contains(e.target as Node)) { onChange(v); onDone() } }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  })
  const box = useRef<HTMLDivElement>(null)
  const r = anchor?.getBoundingClientRect()
  const ui = (
    <div ref={box} className={`xeq-src ${block ? 'block' : 'inline'}`} contentEditable={false}
      style={!block && r ? { left: Math.max(8, Math.min(r.left, window.innerWidth - 380)), top: r.bottom + 6 } : undefined}
      onKeyDown={e => e.stopPropagation()}>
      <textarea ref={ref} value={v} rows={block ? 3 : 1} spellCheck={false} placeholder={block ? 'E = mc^2' : 'x^2'}
        onChange={e => { setV(e.target.value); if (block) onChange(e.target.value) }}
        onKeyDown={e => {
          if (e.key === 'Escape' || (e.key === 'Enter' && (!block || e.metaKey))) { e.preventDefault(); onChange(v); onDone() }
        }} />
      <button className="done" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(v); onDone() }}>Done <kbd>{block ? '⌘↩' : '↩'}</kbd></button>
    </div>
  )
  return block ? ui : createPortal(ui, document.body)
}

function BlockEquation({ latex, set, editable }: { latex: string; set: (v: string) => void; editable: boolean }) {
  const [open, setOpen] = useState(!latex && editable)
  const html = tex(latex, true)
  return (
    <div className={`xeq-block ${open ? 'open' : ''}`} contentEditable={false}>
      <div className="xeq-view" onClick={() => editable && setOpen(true)}>
        {latex.trim() ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <span className="xeq-empty"><b>√x</b> Add a TeX equation</span>}
      </div>
      {open && <EquationSource block value={latex} onChange={set} onDone={() => setOpen(false)} />}
    </div>
  )
}

export const EquationBlock = createReactBlockSpec(
  { type: 'equation', propSchema: { latex: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => <BlockEquation latex={block.props.latex} editable={editor.isEditable}
      set={v => { if (v !== block.props.latex) editor.updateBlock(block, { props: { latex: v } }) }} />,
    toExternalHTML: ({ block }) => <div className="xeq-block"><span dangerouslySetInnerHTML={{ __html: tex(block.props.latex, true) }} /></div>
  }
)

function InlineEquationView({ latex, set }: { latex: string; set: (v: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(!latex)
  return (
    <span ref={ref} className={`xeq-inline ${open ? 'open' : ''}`} onClick={() => setOpen(true)}>
      {latex.trim() ? <span dangerouslySetInnerHTML={{ __html: tex(latex, false) }} /> : <span className="xeq-empty">√x New equation</span>}
      {open && <EquationSource value={latex} anchor={ref.current} onChange={set} onDone={() => setOpen(false)} />}
    </span>
  )
}

export const InlineEquation = createReactInlineContentSpec(
  { type: 'inlineEquation', propSchema: { latex: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent, updateInlineContent }) => <InlineEquationView latex={inlineContent.props.latex}
      set={v => { if (v !== inlineContent.props.latex) updateInlineContent({ type: 'inlineEquation', props: { latex: v } }) }} />,
    toExternalHTML: ({ inlineContent }) => <span dangerouslySetInnerHTML={{ __html: tex(inlineContent.props.latex, false) }} />
  }
)

/* ---------- Callout ---------- */

function CalloutIcon({ icon, onPick, editable }: { icon: string; onPick: (v: string) => void; editable: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <span className="xcallout-ic" contentEditable={false} title={editable ? 'Change icon' : undefined}
        onMouseDown={e => e.preventDefault()} onClick={e => editable && setAnchor(e.currentTarget)}>
        <IconGlyph icon={icon || '💡'} size={20} />
      </span>
      {anchor && <IconPicker anchor={anchor} value={icon} onPick={v => { onPick(v || '💡'); setAnchor(null) }} onClose={() => setAnchor(null)} />}
    </>
  )
}

export const CalloutBlock = createReactBlockSpec(
  { type: 'callout', propSchema: { textColor: defaultProps.textColor, backgroundColor: defaultProps.backgroundColor, icon: { default: '💡' } }, content: 'inline' },
  {
    render: ({ block, editor, contentRef }) => (
      <div className="xcallout">
        <CalloutIcon icon={block.props.icon} editable={editor.isEditable} onPick={icon => editor.updateBlock(block, { props: { icon } })} />
        <div className="xcallout-text" ref={contentRef} />
      </div>
    )
  }
)

/* ---------- Columns (layout blocks: a row of columns, each holding blocks) ---------- */

export const ColumnListBlock = createReactBlockSpec(
  { type: 'columnList', propSchema: {}, content: 'none', layoutOnly: true, children: { allow: ['column'], min: 2 } },
  { renderFrame: ({ slotRef }) => <div className="xcols" ref={slotRef} /> }
)

type ColEditor = {
  getBlock: (id: string) => { id: string; type: string; props: Record<string, unknown>; children: { id: string }[] } | undefined
  getParentBlock: (id: string) => { id: string; children: { id: string; props?: Record<string, unknown> }[] } | undefined
  updateBlock: (id: string, update: { props: Record<string, unknown> }) => void
  transact: (fn: () => void) => void
  isEditable: boolean
}

/** A column's frame: its blocks, its share of the row (the `width` prop, a flex ratio), and a
 *  handle on its left edge that resizes it against the column before it, as in Notion. */
function ColumnFrame({ id, width, editor, slotRef }: { id: string; width: number; editor: ColEditor; slotRef: (el: HTMLElement | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  // The frame is the flex item (the node views around it are display: contents).
  const host = () => ref.current
  useEffect(() => { const h = host(); if (h) h.style.flexGrow = String(width > 0 ? width : 1) })
  const begin = (e: React.MouseEvent) => {
    if (!editor.isEditable) return
    const parent = editor.getParentBlock(id)
    const i = parent?.children.findIndex(c => c.id === id) ?? -1
    const prevId = i > 0 ? parent!.children[i - 1].id : null
    const me = host()
    const frames = me ? [...(me.closest('.xcols')?.querySelectorAll<HTMLElement>('.xcol-frame') ?? [])] : []
    const prev = me ? frames[frames.indexOf(me) - 1] ?? null : null
    if (!prevId || !me || !prev) return
    e.preventDefault(); e.stopPropagation()
    const ga = Number(editor.getBlock(prevId)?.props.width) || 1, gb = width > 0 ? width : 1
    const wa = prev.getBoundingClientRect().width, wb = me.getBoundingClientRect().width
    const x0 = e.clientX, min = 80
    let na = ga, nb = gb
    document.body.classList.add('xcol-resizing')
    const move = (ev: MouseEvent) => {
      const dx = Math.max(min - wa, Math.min(wb - min, ev.clientX - x0))
      na = ((ga + gb) * (wa + dx)) / (wa + wb); nb = ga + gb - na
      prev.style.flexGrow = String(na); me.style.flexGrow = String(nb)
    }
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up)
      document.body.classList.remove('xcol-resizing')
      const r = (n: number) => Math.round(n * 1000) / 1000
      if (Math.abs(na - ga) > 0.001) editor.transact(() => { editor.updateBlock(prevId, { props: { width: r(na) } }); editor.updateBlock(id, { props: { width: r(nb) } }) })
    }
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
  }
  return (
    <div className="xcol-frame" ref={ref}>
      <div className="xcol-resize" contentEditable={false} title="Drag to resize the columns" onMouseDown={begin} />
      <div className="xcol" ref={slotRef} />
    </div>
  )
}

export const ColumnBlock = createReactBlockSpec(
  { type: 'column', propSchema: { width: { default: 1 } }, content: 'none', layoutOnly: true, placeable: 'namedOnly', children: { exclude: ['columnList'] } },
  { renderFrame: ({ block, editor, slotRef }) => <ColumnFrame id={block.id} width={Number(block.props.width) || 1} editor={editor as unknown as ColEditor} slotRef={slotRef as (el: HTMLElement | null) => void} /> }
)

/* ---------- Table of contents ---------- */

export type Heading = { id: string; level: number; text: string }

type AnyBlock = { id: string; type: string; props: Record<string, unknown>; content?: unknown; children: AnyBlock[] }

export function plainText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content.map((c: { type: string; text?: string; props?: Record<string, string>; content?: unknown }) =>
    c.type === 'text' ? c.text ?? '' : c.type === 'link' ? plainText(c.content) : c.type === 'pageLink' ? (pageById(c.props?.pageId ?? '')?.title || 'Untitled')
      : c.type === 'inlineEquation' ? c.props?.latex ?? '' : c.type === 'mention' ? '@' + (c.props?.agent ?? '') : '').join('')
}

/** Every heading in the document, in order, inside toggles and columns too. */
export function headingsOf(blocks: AnyBlock[]): Heading[] {
  const out: Heading[] = []
  const walk = (bs: AnyBlock[]) => bs.forEach(b => {
    if (b.type === 'heading' && (b.props.level as number) <= 3) {
      const text = plainText(b.content).trim()
      if (text) out.push({ id: b.id, level: b.props.level as number, text })
    }
    walk(b.children ?? [])
  })
  walk(blocks)
  return out
}

/** Live headings of an editor. */
export function useHeadings(editor: { document: unknown; onChange: (fn: () => void) => (() => void) | void }) {
  const [hs, setHs] = useState<Heading[]>(() => headingsOf(editor.document as AnyBlock[]))
  useEffect(() => {
    let t: number | undefined
    const update = () => { window.clearTimeout(t); t = window.setTimeout(() => setHs(prev => {
      const next = headingsOf(editor.document as AnyBlock[])
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
    }), 120) }
    update()
    const off = editor.onChange(update)
    return () => { window.clearTimeout(t); if (typeof off === 'function') off() }
  }, [editor])
  return hs
}

export function scrollToBlock(id: string) {
  const el = document.querySelector<HTMLElement>(`.page-editor [data-id="${id}"]`)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  el.classList.remove('xflash'); void el.offsetWidth; el.classList.add('xflash')
}

function TocView({ editor }: { editor: Parameters<typeof useHeadings>[0] }) {
  const hs = useHeadings(editor)
  const top = Math.min(...hs.map(h => h.level), 3)
  return (
    <nav className="xtoc" contentEditable={false}>
      {hs.length === 0 && <div className="xtoc-empty">Add headings to make a table of contents.</div>}
      {hs.map(h => (
        <button key={h.id} className="xtoc-i" style={{ paddingLeft: 2 + (h.level - top) * 24 }} onClick={() => scrollToBlock(h.id)}>{h.text}</button>
      ))}
    </nav>
  )
}

export const TocBlock = createReactBlockSpec(
  { type: 'toc', propSchema: {}, content: 'none' },
  { render: ({ editor }) => <TocView editor={editor as unknown as Parameters<typeof useHeadings>[0]} /> }
)

/* ---------- Comment highlight (a style whose value is the thread id) ---------- */

/** Rendered once, statically (no hooks): open/resolved looks come from ThreadStyles' CSS. */
function CommentMark({ id, contentRef }: { id: string; contentRef: (el: HTMLElement | null) => void }) {
  return <span className="xcmark" data-thread={id} ref={contentRef} />
}

export const CommentStyle = createReactStyleSpec(
  { type: 'comment', propSchema: 'string' },
  { render: ({ value, contentRef }) => <CommentMark id={value ?? ''} contentRef={contentRef} /> }
)

/* ---------- The schema pieces Page.tsx spreads into its BlockNote schema ---------- */

export const editorBlockSpecs = {
  callout: CalloutBlock(),
  equation: EquationBlock(),
  toc: TocBlock(),
  columnList: ColumnListBlock(),
  column: ColumnBlock()
}
export const editorInlineSpecs = { pageLink: PageLinkInline, inlineEquation: InlineEquation }
export const editorStyleSpecs = { comment: CommentStyle }

export type { ReactNode }
