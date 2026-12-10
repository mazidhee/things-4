import { useEffect, useMemo, useRef, useState } from 'react'
import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec, FormattingToolbar, FormattingToolbarController, getDefaultReactSlashMenuItems, getFormattingToolbarItems, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import { editorBlockSpecs, editorInlineSpecs, editorStyleSpecs, pagesStore } from '../editor/blocks'
import { anchorThreads, CommentButton, CommentsSummary, isOpenThread, ThreadPopover, ThreadStyles } from '../editor/comments'
import { editorEnv } from '../editor/env'
import { fromMarkdown, toMarkdown } from '../editor/markdown'
import { Backlinks, editorSlashItems, exportPDF, Outline, pageItems } from '../editor/PageExtras'
import { threadStore } from '../editor/threads'
import { attachColumnDrop, columnDropCursor, placeInColumns } from '../editor/columnDrop'
import { uploadFile } from '../editor/files'
import { PageProperties } from '../components/PageProperties'
import '../styles/editor.css'
import { Face } from '../components/Face'
import { PERSONAS, PERSONA_ROLE } from '../lib/agents'
import { sendToAgent } from '../chat/Conversation'
import { BlockNoteView } from '@blocknote/mantine'
import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import type { PageStyle } from '../components/TopBar'
import { ago } from '../lib/dates'
import { iconFor } from '../lib/icons'
import * as L from '../lib/lists'
import type { PageDoc, PageFull, Task } from '../lib/types'
import { AddCoverButton, Cover } from '../components/Cover'
import { DatabaseBlock, PageDatabases } from '../components/Database'
import { usePop } from '../components/Popover'
import { IconGlyph, IconPicker } from '../components/IconPicker'
import { Empty, Ring, TaskList } from '../components/TaskRow'

// A Notion-style page: icon, cover, title, then a block editor ("/" menu, Markdown shortcuts,
// drag handles). Sub-pages show as page links in the content; a "Linked to-dos" block shows a
// project's to-dos, live.


/** A link to a sub-page, as a block in its parent's content. */
const PageBlock = createReactBlockSpec(
  { type: 'page', propSchema: { pageId: { default: '' } }, content: 'none' },
  { render: ({ block }) => <PageLink id={block.props.pageId} /> }
)

/** A project's to-dos, live, inside a page. */
const TasksBlock = createReactBlockSpec(
  { type: 'tasks', propSchema: { projectId: { default: '' } }, content: 'none' },
  { render: ({ block, editor }) => <LinkedTasks projectId={block.props.projectId} onPick={id => editor.updateBlock(block, { props: { projectId: id } })} /> }
)

/** A database placed in the page (a table, board, calendar… that agents can fill in). */
const DbBlock = createReactBlockSpec(
  { type: 'database', propSchema: { dbId: { default: '' } }, content: 'none' },
  {
    render: ({ block, editor }) => <DatabaseBlock dbId={block.props.dbId} locked={!editor.isEditable} onRemove={() => editor.removeBlocks([block])} />,
    // What the page's Markdown (what agents read) says in its place.
    toExternalHTML: ({ block }) => <p>▦ Database (id {block.props.dbId}): read it with MAC_DATABASE_READ</p>
  }
)

/** The database blocks in a page body, and whether the body is nothing else (a full-page database). */
function databasesIn(doc: { type: string; props?: unknown; content?: unknown; children?: unknown[] }[]) {
  const ids: string[] = []
  const walk = (bs: typeof doc) => bs.forEach(b => { if (b.type === 'database') ids.push((b.props as { dbId: string }).dbId); walk((b.children ?? []) as typeof doc) })
  walk(doc)
  const only = ids.length === 1 && doc.every(b => b.type === 'database' || (b.type === 'paragraph' && !(b.content as unknown[] | undefined)?.length && !b.children?.length))
  return { ids, only }
}

/** @Agent in a page: the line it's on goes to that agent, who answers on the page. */
const Mention = createReactInlineContentSpec(
  { type: 'mention', propSchema: { agent: { default: 'Work' }, sent: { default: 'no' } }, content: 'none' },
  { render: ({ inlineContent }) => (
    <span className={`xmention ${inlineContent.props.sent === 'yes' ? 'sent' : ''}`} title={inlineContent.props.sent === 'yes' ? `Sent to ${inlineContent.props.agent}` : `${inlineContent.props.agent} gets this line when you move on`}>
      <Face who={inlineContent.props.agent} size="s" />@{inlineContent.props.agent}{inlineContent.props.sent === 'yes' && <span className="ok">✓</span>}
    </span>
  ) }
)

const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, ...editorBlockSpecs, page: PageBlock(), tasks: TasksBlock(), database: DbBlock() }, inlineContentSpecs: { ...defaultInlineContentSpecs, ...editorInlineSpecs, mention: Mention }, styleSpecs: { ...defaultStyleSpecs, ...editorStyleSpecs } })
type Editor = typeof schema.BlockNoteEditor

function PageLink({ id }: { id: string }) {
  const { state, nav } = useWS()
  const p = state.pages.find(x => x.id === id)
  if (!p) return <div className="xpage muted" contentEditable={false}>📄 A page that was moved to Trash</div>
  return (
    <button className="xpage" contentEditable={false} onClick={() => nav('page:' + id)}>
      {p.icon && <span className="e"><IconGlyph icon={p.icon} size={18} /></span>}<span className="t">{p.title || 'Untitled'}</span>
    </button>
  )
}

function LinkedTasks({ projectId, onPick }: { projectId: string; onPick: (id: string) => void }) {
  const { state, nav } = useWS()
  const project = state.tasks.find(t => t.id === projectId)
  if (!project) {
    const projects = state.tasks.filter(t => t.type === 'project' && t.status === 'open')
    return (
      <div className="db" contentEditable={false} style={{ width: '100%' }}>
        <div className="db-title">Linked to-dos</div>
        <div className="muted" style={{ fontSize: 14, margin: '4px 0 8px' }}>Show a project’s to-dos here:</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {projects.map(p => <button key={p.id} className="tbtn" onClick={() => onPick(p.id)}>{iconFor(state, p.id, p.title, 'project')} {p.title}</button>)}
        </div>
      </div>
    )
  }
  const kids = L.children(state, project.id).filter(t => t.status === 'open')
  const prog = L.progress(state, project.id)
  return (
    <div className="db" contentEditable={false} style={{ width: '100%' }}>
      <div className="db-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button className="crumb" onClick={() => nav('project:' + project.id)}>{iconFor(state, project.id, project.title, 'project')} {project.title}</button>
        <Ring ratio={prog.ratio} size={14} /><span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>{prog.done} of {prog.total} done</span>
      </div>
      <TaskList tasks={kids} o={{}} target={{ kind: 'project', id: project.id }} />
    </div>
  )
}

function useDark(appearance: string) {
  const [system, setSystem] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSystem(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return appearance === 'dark' || (appearance !== 'light' && system)
}

export function Page({ id }: { id: string }) {
  const { state, refresh, toast } = useWS()
  const [full, setFull] = useState<PageFull | null>(null)
  const [missing, setMissing] = useState(false)
  const summary = state.pages.find(p => p.id === id)
  // Databases placed in the body as blocks (the rest show under it); null until the editor has filled.
  const [inBody, setInBody] = useState<{ ids: string[]; only: boolean } | null>(null)
  useEffect(() => setInBody(null), [id])
  const style = ((state.meta?.pageStyle as Record<string, PageStyle> | undefined) ?? {})[id] ?? {}
  const [addingProp, setAddingProp] = useState(false)

  useEffect(() => {
    let live = true
    setFull(null); setMissing(false)
    api<PageFull>('GET', `/pages/${id}`).then(p => { if (live) setFull(p) }).catch(() => { if (live) setMissing(true) })
    return () => { live = false }
  }, [id])

  // An agent rewrote the page (Markdown with no blocks): load its version.
  useEffect(() => {
    if (!full || !summary || summary.modified === full.modified || !summary['modified-by']) return
    api<PageFull>('GET', `/pages/${id}`).then(setFull).catch(() => {})
  }, [summary?.modified]) // eslint-disable-line react-hooks/exhaustive-deps

  if (missing) return <div className="page nocover"><Empty emoji="🔍" title="This page isn’t here any more." text="It may be in the Trash." /></div>
  if (!full || !summary) return <div className="loading">Loading…</div>

  const patch = async (changes: Record<string, unknown>) => {
    try { await api('PATCH', `/pages/${id}`, changes); refresh() } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save') }
  }

  return (
    <>
      <Cover coverKey={'page:' + id} />
      <div className={`page ${summary.cover ? '' : 'nocover'} ${inBody?.only ? 'xdb-fullpage' : ''} f-${style.font ?? 'default'} ${style.small ? 'small-text' : ''}`}>
        <div className="page-head">
          <PageIcon icon={summary.icon} onPick={icon => patch({ icon })} />
          <div className="title-tools">
            <AddCoverButton coverKey={'page:' + id} />
            {!style.locked && <button className="xadd-prop" onClick={() => setAddingProp(true)}>☰ Add property</button>}
          </div>
          <h1 className="title" contentEditable={!style.locked} suppressContentEditableWarning spellCheck={false} data-ph="Untitled"
            onBlur={e => { const v = e.currentTarget.textContent?.trim() ?? ''; if (v !== summary.title) patch({ title: v }) }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLElement).blur(); document.querySelector<HTMLElement>('.bn-editor')?.focus() } }}>
            {summary.title}
          </h1>
          <PageProperties page={summary} locked={!!style.locked} adding={addingProp} onAdded={() => setAddingProp(false)} />
          <div className="muted page-meta" style={{ fontSize: 12.5, marginTop: 4 }}>Edited {ago(summary.modified)}{summary['modified-by'] ? ` by ${summary['modified-by']}` : ''}{style.locked ? ' · 🔒 Locked' : ''}<CommentsSummary /></div>
        </div>
        <PageEditor key={id + ':' + full.modified} page={full} locked={!!style.locked}
          onDatabases={d => setInBody(x => (x && x.only === d.only && x.ids.join() === d.ids.join() ? x : d))} />
        <PageDatabases pageId={id} locked={!!style.locked} skip={inBody?.ids ?? null} />
        <Backlinks pageId={id} />
      </div>
    </>
  )
}

/** onSave replaces the page save (a database row's page saves to its row). */
export function PageEditor({ page, locked, onSave, onDatabases }: {
  page: PageFull; locked: boolean; onSave?: (blocks: unknown[], markdown: string) => Promise<unknown>
  /** The database blocks in the body, after it fills and on every change. */
  onDatabases?: (d: { ids: string[]; only: boolean }) => void
}) {
  const { state, refresh, nav } = useWS()
  const dark = useDark(state.preferences.appearance)
  const timer = useRef<number | undefined>(undefined)
  const editor = useCreateBlockNote({ schema, dropCursor: columnDropCursor as never, uploadFile }) as Editor
  const isPage = !onSave
  // Blocks read pages (titles, icons) and navigate outside React too.
  editorEnv.pages = state.pages
  useEffect(() => { pagesStore.changed() }, [state.pages])
  // Drop a block on another's left/right edge: columns.
  useEffect(() => {
    const dom = editor.domElement
    return dom ? attachColumnDrop(editor as never, dom) : undefined
  }, [editor, editor.domElement])
  // Comments change from elsewhere too (an agent replies): reload them with the workspace.
  const loaded = useRef(false)
  useEffect(() => { if (isPage && loaded.current) void threadStore.load(page.id); loaded.current = true }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    editorEnv.nav = nav
    if (!isPage) return
    editorEnv.pageId = page.id; editorEnv.editor = editor
    return () => { if (editorEnv.editor === editor) { editorEnv.editor = null; editorEnv.pageId = '' } }
  }, [editor, nav, isPage, page.id])

  // Fill the editor: saved blocks, or the Markdown an agent wrote. Sub-pages without a link
  // in the content get one at the end, like Notion.
  useEffect(() => {
    let blocks = (Array.isArray(page.blocks) && page.blocks.length ? page.blocks : null) as Editor['document'] | null
    if (!blocks) blocks = page.markdown.trim() ? (fromMarkdown(editor, page.markdown, { subPagesOf: isPage ? page.id : undefined }) as Editor['document']) : null
    if (blocks) editor.replaceBlocks(editor.document, blocks)
    const linked = new Set<string>()
    const walk = (bs: Editor['document']) => bs.forEach(b => {
      if (b.type === 'page') linked.add(b.props.pageId)
      if (Array.isArray(b.content)) (b.content as { type: string; props?: { pageId?: string } }[]).forEach(c => { if (c.type === 'pageLink' && c.props?.pageId) linked.add(c.props.pageId) })
      walk(b.children as Editor['document'])
    })
    walk(editor.document)
    const missing = page.children.filter(c => !linked.has(c.id))
    if (missing.length) editor.insertBlocks(missing.map(c => ({ type: 'page', props: { pageId: c.id } })), editor.document[editor.document.length - 1], 'after')
    // Comments: load this page's threads; ones an agent started get their highlight.
    if (isPage) void threadStore.load(page.id).then(() => { if (!locked) anchorThreads(editor as never) })
    onDatabases?.(databasesIn(editor.document))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    onDatabases?.(databasesIn(editor.document))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      await sendMentions()
      const markdown = toMarkdown(editor, editor.document as never)
      if (onSave) await onSave(editor.document, markdown)
      else await api('PATCH', `/pages/${page.id}`, { blocks: editor.document, markdown })
    }, 600)
  }

  /** A line with an @agent is sent once you've moved off it (it's finished), then marked sent. */
  const sendMentions = async () => {
    const here = editor.getTextCursorPosition().block.id
    const lines: { block: Editor['document'][number]; agents: string[]; text: string }[] = []
    const walk = (bs: Editor['document']) => bs.forEach(b => {
      const content = Array.isArray(b.content) ? (b.content as { type: string; text?: string; props?: { agent: string; sent: string } }[]) : []
      const pending = content.filter(c => c.type === 'mention' && c.props?.sent !== 'yes').map(c => c.props!.agent)
      const text = content.map(c => (c.type === 'mention' ? `@${c.props?.agent}` : c.text ?? '')).join('').trim()
      if (pending.length && b.id !== here && text.replace(/@\w+/g, '').trim().length >= 3) lines.push({ block: b, agents: [...new Set(pending)], text })
      walk(b.children as Editor['document'])
    })
    walk(editor.document)
    for (const { block, agents, text } of lines) {
      const content = (block.content as { type: string; props?: { agent: string; sent: string } }[]).map(c => (c.type === 'mention' ? { ...c, props: { ...c.props!, sent: 'yes' } } : c))
      editor.updateBlock(block, { content } as never)
      for (const agent of agents) {
        const ask = `On my Things 4 page “${page.title || 'Untitled'}” (page id ${page.id}) I tagged you on this line:\n\n> ${text}\n\nDo what it asks. Then put your answer on the page right under that line (read the page with MAC_PAGE_READ and write it back with MAC_PAGE_WRITE, keeping everything else exactly as it is), and tell me here in one line what you did.`
        // Tests set __thingsDryRun so they never message your real agents.
        const w = window as unknown as { __thingsDryRun?: boolean; __thingsSent?: string[] }
        if (w.__thingsDryRun) { (w.__thingsSent ??= []).push(`${agent}: ${text}`); continue }
        await sendToAgent(agent, ask, `From “${page.title || 'Untitled'}”: ${text}`).catch(() => {})
      }
    }
  }

  const agentItems = (query: string) => PERSONAS
    .filter(a => a.toLowerCase().startsWith(query.toLowerCase()))
    .map(a => ({ title: a, subtext: PERSONA_ROLE[a], icon: <Face who={a} size="s" />, group: 'Agents',
      onItemClick: () => editor.insertInlineContent([{ type: 'mention', props: { agent: a, sent: 'no' } } as never, ' ']) }))
  /** A new page from a name typed after [[ or @: a sub-page of this one. */
  const createLinked = async (title: string) => {
    try { const p = await api<PageDoc>('POST', '/pages', { title, parent: page.id }); refresh(); editorEnv.pages = [...editorEnv.pages, p]; return p } catch { return null }
  }
  const linkOpts = { exclude: isPage ? page.id : undefined, create: isPage ? createLinked : undefined }
  const mentionItems = (query: string) => [...agentItems(query), ...pageItems(editor as never, query, { ...linkOpts, limit: query ? 6 : 4, group: 'Pages' })]
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // Test hook: the open page's editor.
  useEffect(() => {
    const w = window as unknown as { __thingsEditor?: unknown; __thingsMarkdown?: unknown }
    w.__thingsEditor = editor
    if (isPage) (w as { __thingsPDF?: unknown }).__thingsPDF = (path: string) => exportPDF(page.title, path)
    ;(w as { __thingsColumns?: unknown }).__thingsColumns = (target: string, ids: string[], where: 'left' | 'right') => placeInColumns(editor as never, target, ids, where)
    w.__thingsMarkdown = { to: () => toMarkdown(editor, editor.document as never), from: (md: string) => fromMarkdown(editor, md, { subPagesOf: page.id }) }
  }, [editor]) // eslint-disable-line react-hooks/exhaustive-deps

  const newSubPage = async () => {
    const child = await api<PageDoc>('POST', '/pages', { title: '', parent: page.id })
    insertOrUpdateBlockForSlashMenu(editor, { type: 'page', props: { pageId: child.id } })
    save(); refresh()
  }

  const items = useMemo(() => (query: string) => filterSuggestionItems([
    ...getDefaultReactSlashMenuItems(editor),
    ...editorSlashItems(editor as never, { pageId: isPage ? page.id : undefined }),
    ...(onSave ? [] : [{ title: 'Page', subtext: 'Embed a sub-page inside this page', aliases: ['page', 'subpage', 'doc'], group: 'Basic blocks', icon: <span>📄</span>, onItemClick: newSubPage },
    { title: 'Database', subtext: 'A table, board or calendar here; agents can fill it in', aliases: ['database', 'db', 'table', 'tracker', 'inline', 'board', 'kanban', 'calendar'], group: 'Things', icon: <span>▦</span>,
      onItemClick: async () => {
        const d = await api<{ id: string }>('POST', '/databases', { page: page.id, title: '' })
        insertOrUpdateBlockForSlashMenu(editor, { type: 'database', props: { dbId: d.id } })
        save(); refresh()
      } },
    { title: 'Database – full page', subtext: 'A new page that is a database', aliases: ['database', 'db', 'fullpage', 'full page'], group: 'Things', icon: <span>▦</span>,
      onItemClick: async () => {
        const child = await api<PageDoc>('POST', '/pages', { title: 'Untitled database', parent: page.id })
        const d = await api<{ id: string }>('POST', '/databases', { page: child.id, title: 'Untitled database' })
        await api('PATCH', `/pages/${child.id}`, { blocks: [{ type: 'database', props: { dbId: d.id } }], markdown: `▦ Database (id ${d.id})` })
        insertOrUpdateBlockForSlashMenu(editor, { type: 'page', props: { pageId: child.id } })
        save(); refresh()
      } }]),
    { title: 'Linked to-dos', subtext: 'Show a project’s to-dos, live', aliases: ['tasks', 'todos'], group: 'Things', icon: <span>☑️</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'tasks', props: { projectId: '' } }) }
  ], query), [editor]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page-editor" onClick={e => {
      // A highlighted comment opens its thread.
      const mark = (e.target as HTMLElement).closest<HTMLElement>('.xcmark[data-thread]')
      if (mark?.dataset.thread && isOpenThread(mark.dataset.thread)) threadStore.setActive(mark.dataset.thread)
    }}>
      <BlockNoteView editor={editor} editable={!locked} theme={dark ? 'dark' : 'light'} slashMenu={false} formattingToolbar={false} onChange={save}>
        <SuggestionMenuController triggerCharacter="/" getItems={async q => items(q)} />
        <SuggestionMenuController triggerCharacter="@" getItems={async q => mentionItems(q)} />
        <SuggestionMenuController triggerCharacter="[[" getItems={async q => pageItems(editor as never, q, linkOpts)} />
        <FormattingToolbarController formattingToolbar={() => (
          <FormattingToolbar>{[...getFormattingToolbarItems(), ...(isPage ? [<CommentButton key="xcomment" />] : [])]}</FormattingToolbar>
        )} />
      </BlockNoteView>
      {isPage && <ThreadPopover editor={editor as never} />}
      {isPage && <ThreadStyles />}
      {isPage && <Outline editor={editor as never} />}
    </div>
  )
}

export function PageIcon({ icon, onPick }: { icon?: string; onPick: (icon: string) => void }) {
  const [anchor, open, close] = usePop()
  return (<>
    {icon
      ? <div className="icon-big" title="Change icon" onClick={e => open(e.currentTarget)} style={{ cursor: 'pointer' }}><IconGlyph icon={icon} size={78} /></div>
      : <div className="title-tools" style={{ opacity: 1, marginTop: 56 }}><button onClick={e => open(e.currentTarget)}>🙂 Add icon</button></div>}
    {anchor && <IconPicker anchor={anchor} value={icon} onPick={onPick} onClose={close} />}
  </>)
}


/** Sub-pages and to-dos for a project page are reached from here too. */
export function childPages(pages: PageDoc[], parent: string | null, section?: string) {
  return pages.filter(p => (p.parent ?? null) === parent && (parent !== null || !section || p.section === section)).sort((a, b) => a.index - b.index)
}

export type { Task }
