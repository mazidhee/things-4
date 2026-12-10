// Dragging inside databases with mouse events rather than HTML drag and drop: a database can sit
// inside the page editor, and ProseMirror takes over native drag events (and would drop the card
// into the text). A small ghost follows the pointer; the click that ends a drag is swallowed.

export interface DragOpts {
  label: string
  onMove: (x: number, y: number) => void
  onDrop: (x: number, y: number) => void
  onEnd?: () => void
}

export function startDrag(e: { clientX: number; clientY: number; button?: number; preventDefault?: () => void }, o: DragOpts) {
  if (e.button !== undefined && e.button !== 0) return
  const sx = e.clientX, sy = e.clientY
  let ghost: HTMLDivElement | null = null
  const move = (ev: MouseEvent) => {
    // The button was let go somewhere we didn't hear about (outside the window): stop.
    if (ev.buttons === 0) { up(ev); return }
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
      ghost = document.createElement('div')
      ghost.className = 'xdb-ghost'
      ghost.textContent = o.label || 'Untitled'
      document.body.appendChild(ghost)
      document.body.classList.add('xdb-dragging')
      window.getSelection()?.removeAllRanges()
    }
    ev.preventDefault()
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`
    edgeScroll(ev.clientX, ev.clientY)
    o.onMove(ev.clientX, ev.clientY)
  }
  const up = (ev: MouseEvent) => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    document.body.classList.remove('xdb-dragging')
    if (ghost) {
      ghost.remove()
      // The click that follows a drag isn't a click.
      const swallow = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50)
      o.onDrop(ev.clientX, ev.clientY)
    }
    o.onEnd?.()
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

/** The element under the pointer (the ghost never catches it). */
export const under = (x: number, y: number, sel: string) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(sel) ?? null

/** Before or after an element: by its vertical middle, or horizontal when `horizontal`. */
export function side(el: HTMLElement, x: number, y: number, horizontal = false) {
  const r = el.getBoundingClientRect()
  return horizontal ? x > r.left + r.width / 2 : y > r.top + r.height / 2
}

/** A position between two neighbours in a list (positions are fractional, as in moveRow). */
export function between(prev?: number, next?: number) {
  if (prev === undefined && next === undefined) return 1
  if (prev === undefined) return next! - 1
  if (next === undefined) return prev + 1
  return (prev + next) / 2
}

/** Near the edge of a board or a wide table, dragging scrolls it (so far-off columns can be reached). */
function edgeScroll(x: number, y: number) {
  const box = under(x, y, '.xdb-board, .xdb-scroll')
  if (!box) return
  const r = box.getBoundingClientRect(), edge = 48
  if (x < r.left + edge) box.scrollLeft -= 14
  else if (x > r.right - edge) box.scrollLeft += 14
  void y
}
