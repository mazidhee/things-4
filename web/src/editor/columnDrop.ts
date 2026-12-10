import type { EditorView } from 'prosemirror-view'

// Drag a block by its handle onto the left or right edge of another block and the two sit side by
// side in columns (or the block becomes a new column of the columns it's dropped into), as in Notion.

type B = { id: string; type: string; children: B[] }
type Ed = {
  getBlock: (id: string) => B | undefined
  getParentBlock: (b: B | string) => B | undefined
  removeBlocks: (b: B[]) => void
  insertBlocks: (b: unknown[], ref: B, where: 'before' | 'after') => void
  replaceBlocks: (a: B[], b: unknown[]) => void
  transact: (fn: () => void) => void
  prosemirrorView: EditorView
}

const MAX_COLUMNS = 5
let side: { target: string; where: 'left' | 'right' } | null = null

/** Ids of the blocks being dragged by their handle (none for files or text). */
function draggedIds(view: EditorView): string[] {
  const slice = (view as unknown as { dragging?: { slice: { content: { forEach: (f: (n: { type: { name: string }; attrs: Record<string, unknown>; content: unknown }) => void) => void } } } | null }).dragging?.slice
  if (!slice) return []
  const ids: string[] = []
  const take = (frag: { forEach: (f: (n: { type: { name: string }; attrs: Record<string, unknown>; content: unknown }) => void) => void }) => frag.forEach(n => {
    if (n.type.name === 'blockContainer' && typeof n.attrs.id === 'string') ids.push(n.attrs.id)
    else if (n.type.name === 'blockGroup') take(n.content as never)
  })
  take(slice.content)
  return ids
}

/** The block under the pointer that can take columns: a top-level block, or one inside a column. */
function targetAt(x: number, y: number) {
  let el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.bn-block-outer') ?? null
  while (el) {
    const host = el.parentElement?.closest('.xcol, .bn-block-outer')
    if (!host || host.classList.contains('xcol')) return el
    el = host as HTMLElement
  }
  return null
}

export const columnDropCursor = {
  hooks: {
    computeDropPosition: ({ event, view, defaultPosition }: { event: DragEvent; view: EditorView; defaultPosition: { pos: number; orientation: string } | null }) => {
      side = null
      const ids = draggedIds(view)
      if (!ids.length) return defaultPosition as never
      const outer = targetAt(event.clientX, event.clientY)
      const content = outer?.querySelector<HTMLElement>(':scope > .bn-block > .bn-block-content, :scope > .bn-block > .react-renderer > .bn-block-content')
      const id = outer?.dataset.id
      if (!outer || !content || !id || ids.includes(id)) return defaultPosition as never
      const r = content.getBoundingClientRect()
      const edge = Math.min(90, r.width * 0.2)
      const where = event.clientX > r.right - edge ? 'right' : event.clientX < r.left + Math.min(40, edge) ? 'left' : null
      if (!where) return defaultPosition as never
      if ((outer.closest('.xcols')?.querySelectorAll('.xcol').length ?? 0) >= MAX_COLUMNS) return defaultPosition as never
      side = { target: id, where }
      return { pos: view.posAtDOM(outer, 0) - 1, orientation: where === 'left' ? 'block-vertical-left' : 'block-vertical-right' } as never
    }
  }
}

/** Puts `ids` beside `targetId` (left or right): a new column list, or a new column in one. */
export function placeInColumns(editor: Ed, targetId: string, ids: string[], where: 'left' | 'right') {
  const moving = ids.map(id => editor.getBlock(id)).filter((b): b is B => !!b && b.id !== targetId)
  if (!moving.length || !editor.getBlock(targetId)) return false
  editor.transact(() => {
    editor.removeBlocks(moving)
    const target = editor.getBlock(targetId)!
    const parent = editor.getParentBlock(target)
    if (parent?.type === 'column') {
      const list = editor.getParentBlock(parent)
      if ((list?.children.length ?? 0) >= MAX_COLUMNS) return
      editor.insertBlocks([{ type: 'column', children: moving }], parent, where === 'left' ? 'before' : 'after')
    } else {
      const cols = [{ type: 'column', children: [target] }, { type: 'column', children: moving }]
      editor.replaceBlocks([target], [{ type: 'columnList', children: where === 'left' ? cols.reverse() : cols }])
    }
  })
  return true
}

/** Handles the drop when the cursor showed a column edge. Returns a cleanup. */
export function attachColumnDrop(editor: Ed, dom: HTMLElement) {
  const drop = (e: DragEvent) => {
    const s = side
    side = null
    if (!s) return
    const ids = draggedIds(editor.prosemirrorView)
    if (!ids.length) return
    e.preventDefault(); e.stopPropagation()
    placeInColumns(editor, s.target, ids, s.where)
  }
  const leave = () => { side = null }
  dom.addEventListener('drop', drop, true)
  dom.addEventListener('dragend', leave)
  return () => { dom.removeEventListener('drop', drop, true); dom.removeEventListener('dragend', leave) }
}
