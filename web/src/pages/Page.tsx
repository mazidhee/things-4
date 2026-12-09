import { useEffect, useMemo, useRef, useState } from 'react'
import { BlockNoteSchema, defaultBlockSpecs, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { createReactBlockSpec, getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { EMOJI_CHOICES, iconFor } from '../lib/icons'
import * as L from '../lib/lists'
import type { PageDoc, PageFull, Task } from '../lib/types'
import { Icon } from '../components/Icon'
import { MenuItem, Popover, usePop } from '../components/Popover'
import { Empty, Ring, TaskList } from '../components/TaskRow'

// A Notion-style page: icon, cover, title, then a block editor ("/" menu, Markdown shortcuts,
// drag handles). Sub-pages show as page links in the content; a "Linked to-dos" block shows a
// project's to-dos, live.

export const COVERS = [
  'linear-gradient(120deg,#f6d5c3,#f3a683)', 'linear-gradient(120deg,#c3e8f6,#7fb3e0)', 'linear-gradient(120deg,#d9f2d0,#8fcf9a)',
  'linear-gradient(120deg,#efe2fb,#b79be6)', 'linear-gradient(120deg,#fbe9b7,#f1c27d)', 'linear-gradient(135deg,#232526,#414345)',
  'linear-gradient(120deg,#ffd1dc,#f78fb3)', 'linear-gradient(120deg,#e0eafc,#cfdef3)'
]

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

const schema = BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, page: PageBlock(), tasks: TasksBlock() } })
type Editor = typeof schema.BlockNoteEditor

function PageLink({ id }: { id: string }) {
  const { state, nav } = useWS()
  const p = state.pages.find(x => x.id === id)
  if (!p) return <div className="xpage muted" contentEditable={false}>📄 A page that was moved to Trash</div>
  return (
    <button className="xpage" contentEditable={false} onClick={() => nav('page:' + id)}>
      <span className="e">{p.icon || '📄'}</span><span className="t">{p.title || 'Untitled'}</span>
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
      {summary.cover && <PageCover cover={summary.cover} onChange={cover => patch({ cover })} />}
      <div className={`page ${summary.cover ? '' : 'nocover'}`}>
        <div className="page-head">
          <PageIcon icon={summary.icon} onPick={icon => patch({ icon })} />
          <div className="title-tools">
            {!summary.cover && <button onClick={() => patch({ cover: COVERS[Math.floor(Math.random() * COVERS.length)] })}><Icon name="cal" size={14} /> Add cover</button>}
          </div>
          <h1 className="title" contentEditable suppressContentEditableWarning spellCheck={false} data-ph="Untitled"
            onBlur={e => { const v = e.currentTarget.textContent?.trim() ?? ''; if (v !== summary.title) patch({ title: v }) }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLElement).blur(); document.querySelector<HTMLElement>('.bn-editor')?.focus() } }}>
            {summary.title}
          </h1>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>Edited {ago(summary.modified)}{summary['modified-by'] ? ` by ${summary['modified-by']}` : ''}</div>
        </div>
        <PageEditor key={id + ':' + full.modified} page={full} />
      </div>
    </>
  )
}

function PageEditor({ page }: { page: PageFull }) {
  const { state, refresh } = useWS()
  const dark = useDark(state.preferences.appearance)
  const timer = useRef<number | undefined>(undefined)
  const editor = useCreateBlockNote({ schema }) as Editor

  // Fill the editor: saved blocks, or the Markdown an agent wrote. Sub-pages without a link
  // in the content get one at the end, like Notion.
  useEffect(() => {
    let blocks = (Array.isArray(page.blocks) && page.blocks.length ? page.blocks : null) as Editor['document'] | null
    if (!blocks) blocks = page.markdown.trim() ? (editor.tryParseMarkdownToBlocks(page.markdown) as Editor['document']) : null
    if (blocks) editor.replaceBlocks(editor.document, blocks)
    const linked = new Set<string>()
    const walk = (bs: Editor['document']) => bs.forEach(b => { if (b.type === 'page') linked.add(b.props.pageId); walk(b.children as Editor['document']) })
    walk(editor.document)
    const missing = page.children.filter(c => !linked.has(c.id))
    if (missing.length) editor.insertBlocks(missing.map(c => ({ type: 'page', props: { pageId: c.id } })), editor.document[editor.document.length - 1], 'after')
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      const markdown = await editor.blocksToMarkdownLossy(editor.document)
      await api('PATCH', `/pages/${page.id}`, { blocks: editor.document, markdown })
    }, 600)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const newSubPage = async () => {
    const child = await api<PageDoc>('POST', '/pages', { title: '', parent: page.id })
    insertOrUpdateBlockForSlashMenu(editor, { type: 'page', props: { pageId: child.id } })
    save(); refresh()
  }

  const items = useMemo(() => (query: string) => filterSuggestionItems([
    ...getDefaultReactSlashMenuItems(editor),
    { title: 'Page', subtext: 'Embed a sub-page inside this page', aliases: ['page', 'subpage', 'doc'], group: 'Basic blocks', icon: <span>📄</span>, onItemClick: newSubPage },
    { title: 'Linked to-dos', subtext: 'Show a project’s to-dos, live', aliases: ['tasks', 'todos', 'database', 'db'], group: 'Things', icon: <span>☑️</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'tasks', props: { projectId: '' } }) }
  ], query), [editor]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page-editor">
      <BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} slashMenu={false} onChange={save}>
        <SuggestionMenuController triggerCharacter="/" getItems={async q => items(q)} />
      </BlockNoteView>
    </div>
  )
}

export function PageIcon({ icon, onPick }: { icon?: string; onPick: (icon: string) => void }) {
  const [anchor, open, close] = usePop()
  return (<>
    {icon
      ? <div className="icon-big" title="Change icon" onClick={e => open(e.currentTarget)} style={{ cursor: 'pointer' }}>{icon}</div>
      : <div className="title-tools" style={{ opacity: 1, marginTop: 56 }}><button onClick={e => open(e.currentTarget)}>🙂 Add icon</button></div>}
    {anchor && (
      <Popover anchor={anchor} onClose={close} width={292}>
        <div className="ph">Choose an icon</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, padding: '2px 8px 6px' }}>
          {EMOJI_CHOICES.map(e => <button key={e} className="ib" style={{ fontSize: 20, height: 32 }} onClick={() => { close(); onPick(e) }}>{e}</button>)}
        </div>
        {icon && <><div className="mdiv" /><MenuItem onClick={() => { close(); onPick('') }}>Remove icon</MenuItem></>}
      </Popover>
    )}
  </>)
}

function PageCover({ cover, onChange }: { cover: string; onChange: (c: string) => void }) {
  const [anchor, open, close] = usePop()
  return (
    <div className="cover" style={{ background: cover }}>
      <div className="cover-btns">
        <button onClick={e => open(e.currentTarget)}>Change cover</button>
        <button onClick={() => onChange('')}>Remove</button>
      </div>
      {anchor && (
        <Popover anchor={anchor} onClose={close} width={300}>
          <div className="ph">Gradients</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, padding: '4px 10px 8px' }}>
            {COVERS.map(c => <button key={c} onClick={() => { close(); onChange(c) }} style={{ height: 40, borderRadius: 4, background: c }} />)}
          </div>
        </Popover>
      )}
    </div>
  )
}

/** Sub-pages and to-dos for a project page are reached from here too. */
export function childPages(pages: PageDoc[], parent: string | null, section?: string) {
  return pages.filter(p => (p.parent ?? null) === parent && (parent !== null || !section || p.section === section)).sort((a, b) => a.index - b.index)
}

export type { Task }
