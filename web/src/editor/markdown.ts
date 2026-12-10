import { pageById, pageByTitle, editorEnv } from './env'

// Page Markdown for agents (and Markdown export), both ways. BlockNote's own Markdown handles
// the standard blocks; Things 4's blocks get a readable form that comes back as the same block:
//   [[Page name]]                                 a link to a page (also how sub-pages are listed)
//   $x^2$  and  $$ … $$                           inline and block equations
//   <aside> 💡 text … </aside>                    a callout (icon="…" / color="…" optional)
//   <details><summary>## Title</summary> … </details>   a toggle heading (no #: a toggle list)
//   <columns><column> … </column>…</columns>      columns
//   [TOC]                                         a table of contents

type Inline = { type: string; text?: string; styles?: Record<string, unknown>; props?: Record<string, unknown>; content?: Inline[] | string; href?: string }
type Block = { id?: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: Block[] }
type MDEditor = { blocksToMarkdownLossy: (b: never[]) => string; tryParseMarkdownToBlocks: (md: string) => unknown[] }

const CUSTOM = new Set(['callout', 'equation', 'toc', 'columnList', 'column', 'page', 'toggleListItem'])
const isCustom = (b: Block) => CUSTOM.has(b.type) || (b.type === 'heading' && !!b.props?.isToggleable)
const titleOf = (id: string) => (pageById(id)?.title || 'Untitled').replace(/\]\]/g, '] ]')
const plainEmoji = (icon: string) => !!icon && !/^(ph:|img:)/.test(icon)

/* ---------- Blocks → Markdown ---------- */

export function toMarkdown(editor: MDEditor, blocks: Block[]): string {
  return serialize(editor, blocks).replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

function serialize(editor: MDEditor, blocks: Block[]): string {
  const parts: string[] = []
  let run: Block[] = []
  const flush = () => { if (run.length) { parts.push(plain(editor, run)); run = [] } }
  for (const b of blocks) {
    if (isCustom(b)) { flush(); parts.push(custom(editor, b)) } else run.push(b)
  }
  flush()
  return parts.filter(p => p.trim()).join('\n\n')
}

function custom(editor: MDEditor, b: Block): string {
  const kids = b.children?.length ? serialize(editor, b.children) : ''
  const props = b.props ?? {}
  switch (b.type) {
    case 'heading': {
      const head = '#'.repeat(Number(props.level) || 1) + ' ' + inline(editor, b.content)
      return `<details>\n<summary>${head}</summary>\n\n${kids}\n\n</details>`
    }
    case 'toggleListItem':
      return `<details>\n<summary>${inline(editor, b.content)}</summary>\n\n${kids}\n\n</details>`
    case 'callout': {
      const icon = String(props.icon || '💡')
      const color = props.backgroundColor && props.backgroundColor !== 'default' ? ` color="${props.backgroundColor}"` : ''
      const attr = plainEmoji(icon) ? '' : ` icon="${icon}"`
      const text = inline(editor, b.content)
      return `<aside${attr}${color}>\n${plainEmoji(icon) ? icon + ' ' : ''}${text}${kids ? '\n\n' + kids : ''}\n</aside>`
    }
    case 'equation': return `$$\n${String(props.latex ?? '').trim()}\n$$`
    case 'toc': return '[TOC]'
    case 'page': return props.pageId ? `[[${titleOf(String(props.pageId))}]]` : ''
    case 'columnList':
      return `<columns>\n${(b.children ?? []).map(c => `<column>\n\n${serialize(editor, c.children ?? [])}\n\n</column>`).join('\n')}\n</columns>`
    case 'column': return kids
  }
  return ''
}

/** Standard blocks, through BlockNote, with our inline content swapped for tokens it won't escape. */
function plain(editor: MDEditor, run: Block[]): string {
  const tokens: string[] = []
  const blocks = run.map(b => downgrade(b, tokens))
  let md = editor.blocksToMarkdownLossy(blocks as never[])
  md = md.replace(/ZQXT(\d+)ZQX/g, (_, n) => tokens[Number(n)] ?? '')
  return md.trim()
}

function inline(editor: MDEditor, content: unknown): string {
  if (!Array.isArray(content) || !content.length) return ''
  return plain(editor, [{ type: 'paragraph', content }]).replace(/\n+/g, ' ')
}

function token(tokens: string[], text: string) { tokens.push(text); return `ZQXT${tokens.length - 1}ZQX` }

function inlineTokens(content: unknown, tokens: string[]): unknown {
  if (!Array.isArray(content)) return content
  return (content as Inline[]).map(c => {
    if (c.type === 'pageLink') return { type: 'text', text: token(tokens, `[[${titleOf(String(c.props?.pageId ?? ''))}]]`), styles: {} }
    if (c.type === 'inlineEquation') return { type: 'text', text: token(tokens, `$${String(c.props?.latex ?? '').trim()}$`), styles: {} }
    if (c.type === 'mention') return { type: 'text', text: token(tokens, `@${c.props?.agent ?? ''}`), styles: {} }
    if (c.type === 'link') return { ...c, content: inlineTokens(c.content, tokens) }
    if (c.type === 'text' && c.styles && 'comment' in c.styles) { const { comment: _, ...styles } = c.styles; return { ...c, styles } }
    return c
  })
}

/** Our blocks nested inside a list item etc.: the nearest standard block. */
function downgrade(b: Block, tokens: string[]): Block {
  const kids = (b.children ?? []).flatMap(c => c.type === 'columnList' ? (c.children ?? []).flatMap(col => col.children ?? []) : [c]).map(c => downgrade(c, tokens))
  const content = Array.isArray(b.content) ? inlineTokens(b.content, tokens) : b.content
  const p = b.props ?? {}
  switch (b.type) {
    case 'callout': return { type: 'paragraph', content: [{ type: 'text', text: token(tokens, plainEmoji(String(p.icon)) ? String(p.icon) + ' ' : ''), styles: {} }, ...(content as Inline[] ?? [])], children: kids }
    case 'equation': return { type: 'paragraph', content: [{ type: 'text', text: token(tokens, `$$${String(p.latex ?? '')}$$`), styles: {} }], children: kids }
    case 'toc': return { type: 'paragraph', content: [{ type: 'text', text: token(tokens, '[TOC]'), styles: {} }], children: kids }
    case 'page': return { type: 'paragraph', content: [{ type: 'text', text: token(tokens, `[[${titleOf(String(p.pageId ?? ''))}]]`), styles: {} }], children: kids }
    case 'toggleListItem': return { type: 'bulletListItem', content, children: kids }
    case 'heading': return { type: 'heading', props: { level: p.level }, content, children: kids }
    case 'column': case 'columnList': return { type: 'paragraph', content: [], children: kids }
  }
  if (b.type === 'table' && b.content && typeof b.content === 'object' && 'rows' in (b.content as object)) {
    const t = b.content as { rows: { cells: unknown[] }[] }
    return { ...b, content: { ...t, rows: t.rows.map(r => ({ ...r, cells: r.cells.map(cell => Array.isArray(cell) ? inlineTokens(cell, tokens) : (cell && typeof cell === 'object' && 'content' in cell ? { ...cell, content: inlineTokens((cell as { content: unknown }).content, tokens) } : cell)) })) } }
  }
  return { ...b, content, children: kids }
}

/* ---------- Markdown → blocks ---------- */

export function fromMarkdown(editor: MDEditor, md: string, opts: { subPagesOf?: string } = {}): Block[] {
  return parse(editor, md.replace(/\r\n?/g, '\n'), opts)
}

function parse(editor: MDEditor, md: string, opts: { subPagesOf?: string }): Block[] {
  const lines = md.split('\n')
  const out: Block[] = []
  let buf: string[] = []
  let fence: string | null = null
  const flush = () => { if (buf.join('\n').trim()) out.push(...parsePlain(editor, buf.join('\n'), opts)); buf = [] }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], t = line.trim()
    const f = /^(```|~~~)/.exec(t)
    if (fence) { buf.push(line); if (f && t.startsWith(fence)) fence = null; continue }
    if (f) { fence = f[1]; buf.push(line); continue }
    if (t.startsWith('$$')) {
      // $$ on its own line, or $$ … $$ on one line.
      const one = /^\$\$(.+)\$\$$/.exec(t)
      if (one) { flush(); out.push({ type: 'equation', props: { latex: one[1].trim() } }); continue }
      if (t === '$$' || !t.slice(2).includes('$$')) {
        let j = i + 1; const body: string[] = t.length > 2 ? [t.slice(2)] : []
        while (j < lines.length && !lines[j].trim().endsWith('$$')) body.push(lines[j++])
        if (j < lines.length) {
          const last = lines[j].trim().slice(0, -2); if (last) body.push(last)
          flush(); out.push({ type: 'equation', props: { latex: body.join('\n').trim() } }); i = j; continue
        }
      }
    }
    if (/^\[\[?TOC\]\]?$/i.test(t) || /^\[\[_TOC_\]\]$/i.test(t)) { flush(); out.push({ type: 'toc' }); continue }
    const tag = /^<(aside|details|columns)\b([^>]*)>/i.exec(t)
    if (tag) {
      const name = tag[1].toLowerCase()
      const end = closing(lines, i, name)
      if (end >= 0) {
        flush()
        const inner = innerOf(lines.slice(i, end + 1).join('\n'), name)
        if (name === 'aside') out.push(callout(editor, inner, tag[2], opts))
        else if (name === 'details') out.push(toggle(editor, inner, opts))
        else out.push(columns(editor, inner, opts))
        i = end; continue
      }
    }
    buf.push(line)
  }
  flush()
  return out
}

/** The line that closes the tag opened on line `start` (nested ones counted), or -1. */
function closing(lines: string[], start: number, name: string): number {
  let depth = 0
  const open = new RegExp(`<${name}\\b`, 'gi'), close = new RegExp(`</${name}>`, 'gi')
  for (let j = start; j < lines.length; j++) {
    depth += (lines[j].match(open)?.length ?? 0) - (lines[j].match(close)?.length ?? 0)
    if (depth <= 0) return j
  }
  return -1
}

function innerOf(text: string, name: string) {
  const a = text.search(new RegExp(`<${name}\\b[^>]*>`, 'i'))
  const openLen = (new RegExp(`<${name}\\b[^>]*>`, 'i').exec(text)?.[0].length ?? 0)
  const b = text.toLowerCase().lastIndexOf(`</${name}>`)
  return text.slice(a + openLen, b < 0 ? undefined : b)
}

function attr(attrs: string, name: string) {
  return new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs)?.[1]
}

const EMOJI = /^\s*((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍(?:\p{Extended_Pictographic})|\p{Emoji_Modifier}|\p{Regional_Indicator})*)\s*/u
const COLORS = new Set(['gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'])

function callout(editor: MDEditor, inner: string, attrs: string, opts: { subPagesOf?: string }): Block {
  let icon = attr(attrs, 'icon') ?? ''
  let text = inner.replace(/^\s*\n/, '')
  // Notion writes an <img> for a custom icon; drop it.
  text = text.replace(/^\s*<img[^>]*>\s*/i, '')
  if (!icon) { const m = EMOJI.exec(text); if (m) { icon = m[1]; text = text.slice(m[0].length) } }
  const blocks = parse(editor, text.trim(), opts)
  const first = blocks[0]
  const color = attr(attrs, 'color')
  const props: Record<string, unknown> = { icon: icon || '💡' }
  if (color && COLORS.has(color.replace(/_background$/, ''))) props.backgroundColor = color.replace(/_background$/, '')
  if (first && first.type === 'paragraph') return { type: 'callout', props, content: first.content, children: [...(first.children ?? []), ...blocks.slice(1)] }
  return { type: 'callout', props, content: [], children: blocks }
}

function toggle(editor: MDEditor, inner: string, opts: { subPagesOf?: string }): Block {
  const m = /<summary>([\s\S]*?)<\/summary>/i.exec(inner)
  let summary = (m?.[1] ?? '').trim()
  const rest = m ? inner.slice(m.index + m[0].length) : inner
  let level = 0
  const h = /^<h([1-6])>([\s\S]*)<\/h\1>$/i.exec(summary)
  if (h) { level = Number(h[1]); summary = h[2] } else {
    const hm = /^(#{1,6})\s+(.*)$/.exec(summary)
    if (hm) { level = hm[1].length; summary = hm[2] }
  }
  const content = parsePlain(editor, summary.replace(/<\/?(strong|b)>/gi, '**'), opts)[0]?.content ?? []
  const children = parse(editor, rest.trim(), opts)
  if (level) return { type: 'heading', props: { level: Math.min(level, 3), isToggleable: true }, content, children }
  return { type: 'toggleListItem', content, children }
}

function columns(editor: MDEditor, inner: string, opts: { subPagesOf?: string }): Block {
  const cols: Block[] = []
  const re = /<column\b[^>]*>([\s\S]*?)<\/column>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(inner))) {
    const kids = parse(editor, m[1].trim(), opts)
    cols.push({ type: 'column', children: kids.length ? kids : [{ type: 'paragraph' }] })
  }
  while (cols.length < 2) cols.push({ type: 'column', children: [{ type: 'paragraph' }] })
  return { type: 'columnList', children: cols }
}

/** Standard Markdown through BlockNote, with [[links]] and $equations$ kept out of its way. */
function parsePlain(editor: MDEditor, md: string, opts: { subPagesOf?: string }): Block[] {
  const saved: Inline[] = []
  const keep = (c: Inline) => { saved.push(c); return `ZQXP${saved.length - 1}ZQX` }
  // Not inside `code`.
  const protectedMd = md.split(/(`[^`\n]*`)/).map((seg, n) => n % 2 ? seg : seg
    .replace(/\[\[([^\[\]\n]+?)\]\]/g, (all, name: string) => {
      const p = pageByTitle(name)
      return p ? keep({ type: 'pageLink', props: { pageId: p.id } }) : all.replace(/\[/g, '\\[')
    })
    .replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\w$])/g, (_, pre: string, tex: string) => pre + keep({ type: 'inlineEquation', props: { latex: tex } }))
  ).join('')
  const blocks = editor.tryParseMarkdownToBlocks(protectedMd) as Block[]
  const restore = (content: unknown): unknown => {
    if (!Array.isArray(content)) return content
    return (content as Inline[]).flatMap((c): Inline[] => {
      if (c.type === 'link') {
        // A things4:// link to a page becomes a page link.
        const id = /things4:\/\/\/show\?page=([\w-]+)/.exec(c.href ?? '')?.[1]
        if (id && pageById(id)) return [{ type: 'pageLink', props: { pageId: id } }]
        return [{ ...c, content: restore(c.content) as Inline[] }]
      }
      if (c.type !== 'text' || !c.text?.includes('ZQXP')) return [c]
      return c.text.split(/(ZQXP\d+ZQX)/).filter(Boolean).map(part => {
        const n = /^ZQXP(\d+)ZQX$/.exec(part)
        return n ? saved[Number(n[1])] : { ...c, text: part }
      })
    })
  }
  const fix = (bs: Block[]): Block[] => bs.map(b => {
    const content = restore(b.content)
    const kids = fix(b.children ?? [])
    // A line that's only a link to one of this page's sub-pages is the sub-page itself.
    if (opts.subPagesOf && b.type === 'paragraph' && Array.isArray(content) && content.length === 1 && (content[0] as Inline).type === 'pageLink') {
      const id = String((content[0] as Inline).props?.pageId)
      if (pageById(id)?.parent === opts.subPagesOf) return { type: 'page', props: { pageId: id }, children: kids }
    }
    // A database's line ("▦ Database (id …)") is the database itself.
    const db = b.type === 'paragraph' && Array.isArray(content) && content.length === 1 ? /^▦ Database \(id ([\w-]+)\)/.exec((content[0] as Inline).text ?? '') : null
    if (db) return { type: 'database', props: { dbId: db[1] }, children: kids }
    if (b.type === 'table' && b.content && typeof b.content === 'object') {
      const t = b.content as { rows: { cells: unknown[] }[] }
      return { ...b, content: { ...t, rows: t.rows.map(r => ({ ...r, cells: r.cells.map(cell => Array.isArray(cell) ? restore(cell) : (cell && typeof cell === 'object' && 'content' in cell ? { ...cell, content: restore((cell as { content: unknown }).content) } : cell)) })) }, children: kids }
    }
    return { ...b, content, children: kids }
  })
  return fix(blocks)
}

export { editorEnv }
