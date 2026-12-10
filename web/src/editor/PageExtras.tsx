import { useEffect, useState } from 'react'
import type { DefaultReactSuggestionItem } from '@blocknote/react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import type { PageDoc } from '../lib/types'
import { IconGlyph } from '../components/IconPicker'
import { PageGlyph, scrollToBlock, useHeadings } from './blocks'
import { editorEnv, findPages } from './env'
import { toMarkdown } from './markdown'
import { suggestJournalDate } from '../lib/affine/journal-date'
import { JOURNAL } from '../lib/features'
import { journalTitle, parseDayKey } from '../lib/affine/day'

// Around the editor: page links in menus, the slash menu's Things 4 blocks, backlinks,
// the floating outline, and export.

type Ed = Parameters<typeof useHeadings>[0] & {
  insertInlineContent: (c: never) => void
  insertBlocks: (b: never[], ref: unknown, where: 'before' | 'after') => unknown[]
  getTextCursorPosition: () => { block: { id: string; type: string; content?: unknown } }
  removeBlocks: (b: unknown[]) => void
  setTextCursorPosition: (b: unknown, where?: 'start' | 'end') => void
  getSelectedText: () => string
  getExtension: (name: string) => { openSuggestionMenu?: (t: string, o?: object) => void } | undefined
  updateBlock: (b: unknown, u: never) => void
  focus: () => void
}

/* ---------- Picking a page: [[ and @ ---------- */

export type MenuItem = DefaultReactSuggestionItem

export function pageItems(editor: Ed, query: string, opts: { exclude?: string; create?: (title: string) => Promise<PageDoc | null>; limit?: number; group?: string }): MenuItem[] {
  const insert = (id: string) => editor.insertInlineContent([{ type: 'pageLink', props: { pageId: id } }, ' '] as never)
  const pages = findPages(query, opts.limit ?? 8, opts.exclude)
  const crumb = (p: PageDoc) => {
    const parent = p.parent ? editorEnv.pages.find(x => x.id === p.parent) : undefined
    return parent ? `in ${parent.title || 'Untitled'}` : p.section === 'work' ? 'Work' : p.section === 'journal' ? 'Journal' : 'Personal'
  }
  const items: MenuItem[] = pages.map(p => ({
    title: p.title || 'Untitled', subtext: crumb(p), group: opts.group ?? 'Link to page',
    icon: <span className="xpick-ic">{p.icon ? <IconGlyph icon={p.icon} size={16} /> : <PageGlyph />}</span>,
    onItemClick: () => insert(p.id)
  }))
  // A date ("today", "next fri", "dec 24"): link that day's journal page, made if needed (AFFiNE's
  // journal suggestions in its @ menu).
  const sug = JOURNAL && query.trim() ? suggestJournalDate(query) : null
  const day = sug && parseDayKey(sug.dateString)
  if (sug && day) {
    const existing = editorEnv.pages.find(p => p.props?.journal === sug.dateString)
    items.unshift({ title: `${sug.alias ? sug.alias + ' · ' : ''}${journalTitle(day)}`, subtext: existing ? 'Journal' : 'Journal (new page for that day)', group: opts.group ?? 'Link to page',
      icon: <span className="xpick-ic">▦</span>,
      onItemClick: () => {
        if (existing) return insert(existing.id)
        void api<PageDoc>('POST', `/journal/${sug.dateString}`, {}).then(p => { editorEnv.pages = [...editorEnv.pages, p]; insert(p.id) }, () => {})
      } })
  }
  const name = query.trim()
  if (name && opts.create && !pages.some(p => (p.title || '').toLowerCase() === name.toLowerCase())) {
    items.push({ title: `New page “${name}”`, subtext: 'Create it inside this page and link to it', group: opts.group ?? 'Link to page',
      icon: <span className="xpick-ic">＋</span>,
      onItemClick: () => { void opts.create!(name).then(p => { if (p) insert(p.id) }) } })
  }
  return items
}

/* ---------- Slash menu: Things 4's blocks ---------- */

export function editorSlashItems(editor: Ed, opts: { pageId?: string }): MenuItem[] {
  const here = () => editor.getTextCursorPosition().block
  /** Puts blocks after the cursor's block (replacing it when it's an empty line). */
  const place = (blocks: unknown[]) => {
    const cur = here()
    const empty = Array.isArray(cur.content) && cur.content.length === 0 && cur.type === 'paragraph'
    const made = editor.insertBlocks(blocks as never[], cur, 'after') as { id: string; children?: { children?: { id: string }[] }[] }[]
    if (empty) editor.removeBlocks([cur])
    return made
  }
  const cols = (n: number) => () => {
    const made = place([{ type: 'columnList', children: Array.from({ length: n }, () => ({ type: 'column', children: [{ type: 'paragraph' }] })) }])
    const first = made[0]?.children?.[0]?.children?.[0]
    if (first) editor.setTextCursorPosition(first, 'start')
  }
  const icon = (s: string) => <span className="xslash-ic">{s}</span>
  const items: MenuItem[] = [
    { title: 'Callout', subtext: 'Make writing stand out', aliases: ['callout', 'note', 'tip', 'info', 'warning', 'aside'], group: 'Basic blocks', icon: icon('💡'),
      onItemClick: () => { const m = place([{ type: 'callout', props: { icon: '💡' } }]) as { id: string }[]; if (m[0]) editor.setTextCursorPosition(m[0], 'end') } },
    { title: '2 columns', subtext: 'Two columns side by side', aliases: ['columns', 'col', 'layout', 'side'], group: 'Layout', icon: icon('▥'), onItemClick: cols(2) },
    { title: '3 columns', subtext: 'Three columns side by side', aliases: ['columns', 'col', 'layout'], group: 'Layout', icon: icon('▥'), onItemClick: cols(3) },
    { title: 'Table of contents', subtext: 'Show an outline of this page', aliases: ['toc', 'outline', 'contents'], group: 'Layout', icon: icon('☰'),
      onItemClick: () => { place([{ type: 'toc' }]) } },
    { title: 'Block equation', subtext: 'Display a standalone math equation', aliases: ['equation', 'math', 'latex', 'tex', 'formula'], group: 'Advanced', icon: icon('∑'),
      onItemClick: () => { place([{ type: 'equation', props: { latex: '' } }]) } },
    { title: 'Inline equation', subtext: 'Insert math in this line', aliases: ['equation', 'math', 'latex', 'inline'], group: 'Advanced', icon: icon('√x'),
      onItemClick: () => editor.insertInlineContent([{ type: 'inlineEquation', props: { latex: '' } }] as never) }
  ]
  if (opts.pageId) items.push({ title: 'Link to page', subtext: 'Link to an existing page', aliases: ['link', 'page', 'mention', '[['], group: 'Basic blocks', icon: icon('↗'),
    onItemClick: () => window.setTimeout(() => editor.getExtension('suggestionMenu')?.openSuggestionMenu?.('[[', { deleteTriggerCharacter: true, ignoreQueryLength: true }), 0) })
  return items
}

/* ---------- Backlinks ---------- */

export type Backlink = { id: string; title: string; icon?: string; context?: string }

export function Backlinks({ pageId }: { pageId: string }) {
  const { state, nav } = useWS()
  const [links, setLinks] = useState<Backlink[]>([])
  const stamp = state.pages.map(p => p.modified).sort().pop()
  useEffect(() => {
    let live = true
    api<Backlink[]>('GET', `/pages/${pageId}/backlinks`).then(l => { if (live) setLinks(l) }).catch(() => {})
    return () => { live = false }
  }, [pageId, stamp])
  if (!links.length) return null
  return (
    <div className="xbacklinks">
      <div className="xbacklinks-h">Linked from <span>{links.length}</span></div>
      {links.map(l => {
        const p = state.pages.find(x => x.id === l.id)
        const icon = p?.icon ?? l.icon
        return (
          <button key={l.id} className="xbacklink" onClick={() => nav('page:' + l.id)}>
            <span className="ic">{icon ? <IconGlyph icon={icon} size={16} /> : <PageGlyph />}</span>
            <span className="t">{p?.title || l.title || 'Untitled'}</span>
            {l.context && <span className="ctx">{l.context}</span>}
          </button>
        )
      })}
    </div>
  )
}

/* ---------- The floating outline (pages with 3+ headings) ---------- */

export function Outline({ editor }: { editor: Ed }) {
  const hs = useHeadings(editor)
  const [current, setCurrent] = useState('')
  const [right, setRight] = useState<number | null>(null)
  useEffect(() => {
    const scroller = document.getElementById('scroll')
    if (!scroller || hs.length < 3) return
    const place = () => {
      const r = scroller.getBoundingClientRect()
      setRight(window.innerWidth - r.right + 14)
    }
    const spy = () => {
      const top = scroller.getBoundingClientRect().top + 90
      let cur = hs[0]?.id ?? ''
      for (const h of hs) {
        const el = document.querySelector(`.page-editor [data-id="${h.id}"]`)
        if (!el) continue
        if (el.getBoundingClientRect().top <= top) cur = h.id; else break
      }
      setCurrent(cur)
    }
    place(); spy()
    const ro = new ResizeObserver(place)
    ro.observe(scroller)
    scroller.addEventListener('scroll', spy, { passive: true })
    return () => { ro.disconnect(); scroller.removeEventListener('scroll', spy) }
  }, [hs])
  if (hs.length < 3 || right === null) return null
  const top = Math.min(...hs.map(h => h.level))
  return (
    <nav className="xoutline" style={{ right }} aria-label="Outline">
      <div className="xoutline-bars">
        {hs.map(h => <span key={h.id} className={`bar l${h.level - top} ${h.id === current ? 'on' : ''}`} />)}
      </div>
      <div className="xoutline-card">
        {hs.map(h => (
          <button key={h.id} className={`xoutline-i l${h.level - top} ${h.id === current ? 'on' : ''}`} onClick={() => scrollToBlock(h.id)}>{h.text}</button>
        ))}
      </div>
    </nav>
  )
}

/* ---------- Export ---------- */

const safeName = (s: string) => (s.trim() || 'Untitled').replace(/[/:\\?%*|"<>]/g, '-').slice(0, 120)

export function exportMarkdown(editor: Ed & { document: unknown[] }, title: string, path?: string) {
  const md = `# ${title || 'Untitled'}\n\n` + toMarkdown(editor as never, editor.document as never)
  nativeAction('saveFile', { name: safeName(title) + '.md', text: md, kind: 'md', ...(path ? { path } : {}) })
  return md
}

/** The page as it looks, as one HTML document (light theme) for the Mac app to print to PDF. */
export function pageHTML(title: string): string {
  const page = document.querySelector('#scroll .page') as HTMLElement | null
  const css: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    try { for (const r of Array.from(sheet.cssRules)) css.push(r.cssText) } catch { /* not readable */ }
  }
  const clone = page?.cloneNode(true) as HTMLElement | undefined
  if (clone) {
    clone.querySelectorAll('[contenteditable]').forEach(e => e.removeAttribute('contenteditable'))
    clone.querySelectorAll('.title-tools, .bn-side-menu, .xbacklinks, .xoutline, .xcomments-sum, .bn-formatting-toolbar, .xeq-src, .page-meta, .bn-trailing-node, [data-print="no"]').forEach(e => e.remove())
    clone.querySelectorAll('.bn-container').forEach(e => e.setAttribute('data-color-scheme', 'light'))
    // Empty paragraphs carry the editor's "type '/' for commands" placeholder; a printed page has none.
    clone.querySelectorAll('.bn-block-outer').forEach(o => {
      const c = o.querySelector(':scope > .bn-block > .bn-block-content[data-content-type="paragraph"]')
      if (c && !c.textContent?.trim() && !o.querySelector('.bn-block-group')) o.remove()
    })
    clone.querySelectorAll('[data-placeholder]').forEach(e => e.removeAttribute('data-placeholder'))
  }
  const body = clone?.outerHTML ?? `<h1>${title}</h1>`
  return `<!doctype html><html data-theme="light"><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>
<style>${css.join('\n')}</style>
<style>
  html,body{background:#fff!important;color:#37352f;margin:0}
  body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .page{max-width:none!important;padding:0!important;margin:0!important}
  .nocover .icon-big{margin-top:0!important}
  .page-editor{margin:6px 0 0!important}
  .page-editor .bn-editor{padding-inline:0!important}
  .xoutline,.bn-side-menu,.xcomments-sum{display:none!important}
  .xcmark{background:none!important;border:0!important}
  .bn-inline-content::before,.bn-inline-content::after,[data-placeholder]::before{content:none!important}
  .bn-block-outer,.xcallout,.xeq-block,pre,table,img{break-inside:avoid}
  h1,h2,h3,[data-content-type="heading"]{break-after:avoid}
</style></head><body class="xprint">${body}</body></html>`
}

export function exportPDF(title: string, path?: string) {
  nativeAction('exportPDF', { name: safeName(title) + '.pdf', html: pageHTML(title), ...(path ? { path } : {}) })
}
