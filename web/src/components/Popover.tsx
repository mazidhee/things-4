import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** A Notion-style menu that opens under (or beside) an anchor element. */
export function Popover({ anchor, onClose, children, width }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 })

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect()
    const el = ref.current
    const w = el?.offsetWidth ?? 240, h = el?.offsetHeight ?? 200
    let left = Math.min(r.left, window.innerWidth - w - 8)
    let top = r.bottom + 4
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4)
    left = Math.max(8, left)
    setPos({ left, top })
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
