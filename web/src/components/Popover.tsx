import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** A Notion-style menu that opens under (or beside) an anchor element. */
export function Popover({ anchor, onClose, children, width }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 })

  // Follows its anchor: content that moves (a row added above, a cell that grows, a scroll, the
  // window resizing, the menu's own size changing) moves the popover with it. Once it has opened
  // on one side it stays there unless that side no longer fits, so it doesn't flicker.
  useLayoutEffect(() => {
    let frame = 0, last = '', above: boolean | null = null
    const place = () => {
      const el = ref.current
      const r = anchor.getBoundingClientRect()
      const w = el?.offsetWidth ?? 240, h = el?.offsetHeight ?? 200
      const key = `${r.left},${r.top},${r.bottom},${w},${h},${window.innerWidth},${window.innerHeight}`
      if (key !== last) {
        last = key
        // An anchor that left the page (re-rendered away): stay where it was.
        if (anchor.isConnected && (r.width || r.height)) {
          const fitsBelow = r.bottom + 4 + h <= window.innerHeight - 8
          if (above === null || (above === false && !fitsBelow) || (above && fitsBelow && r.top - h - 4 < 8)) above = !fitsBelow
          const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
          const top = above ? Math.max(8, r.top - h - 4) : r.bottom + 4
          setPos(p => (p.left === left && p.top === top ? p : { left, top }))
        }
      }
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [anchor])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [anchor, onClose])

  return createPortal(
    <div ref={ref} className="pop" style={{ left: pos.left, top: pos.top, width }}>{children}</div>,
    document.body
  )
}

export function MenuItem({ children, onClick, checked, hint }: { children: ReactNode; onClick: () => void; checked?: boolean; hint?: string }) {
  return (
    <button className="mi" onClick={onClick}>
      <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>{children}</span>
      {hint && <span className="kbd muted" style={{ fontSize: 12 }}>{hint}</span>}
      {checked && <span style={{ color: 'var(--accent)' }}>✓</span>}
    </button>
  )
}

/** Popover state for one anchor: const [pop, open, close] = usePop(). */
export function usePop() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return [anchor, (el: HTMLElement) => setAnchor(el), () => setAnchor(null)] as const
}
