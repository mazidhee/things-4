import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { Popover, usePop } from './Popover'

// Notion-style covers for pages, projects, areas and Home: gradients, colours, or your own
// image (shrunk before it's saved), with Reposition and Remove.

export const GRADIENTS = [
  'linear-gradient(120deg,#f6d5c3,#f3a683)', 'linear-gradient(120deg,#c3e8f6,#7fb3e0)', 'linear-gradient(120deg,#d9f2d0,#8fcf9a)',
  'linear-gradient(120deg,#efe2fb,#b79be6)', 'linear-gradient(120deg,#fbe9b7,#f1c27d)', 'linear-gradient(135deg,#232526,#414345)',
  'linear-gradient(120deg,#ffd1dc,#f78fb3)', 'linear-gradient(120deg,#e0eafc,#cfdef3)', 'linear-gradient(160deg,#0f2027,#2c5364)',
  'linear-gradient(120deg,#fdfcfb,#e2d1c3)', 'linear-gradient(120deg,#a1c4fd,#c2e9fb)', 'linear-gradient(120deg,#ff9a9e,#fecfef)'
]
export const COLORS = ['#e9e5e3', '#f4eeee', '#faebdd', '#fbf3db', '#edf3ec', '#e7f3f8', '#f6f3f9', '#faf1f5', '#fdebec', '#37352f', '#2f3437', '#0b6e99']

export const randomCover = () => GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)]

/** Where each kind of thing keeps its cover: pages in the page, everything else in the workspace settings. */
export function useCoverStore(key: string) {
  const { state, refresh } = useWS()
  const covers = (state.meta?.covers as Record<string, string> | undefined) ?? {}
  const positions = (state.meta?.coverPos as Record<string, number> | undefined) ?? {}
  const page = key.startsWith('page:') ? state.pages.find(p => p.id === key.slice(5)) : undefined
  const value = page ? page.cover ?? '' : covers[key] ?? ''
  const set = async (v: string) => {
    if (page) await api('PATCH', `/pages/${page.id}`, { cover: v })
    else await api('PATCH', '/ui/meta', { covers: { ...covers, [key]: v || undefined } })
    refresh()
  }
  const setPos = async (y: number) => { await api('PATCH', '/ui/meta', { coverPos: { ...positions, [key]: Math.round(y) } }); refresh() }
  return { value, pos: positions[key] ?? 50, set, setPos }
}

/** Shrinks a picked image to at most 1800px wide, as a JPEG data URL. */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 1800 / img.width)
      const c = document.createElement('canvas')
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

export function CoverPicker({ coverKey, anchor, onClose }: { coverKey: string; anchor: HTMLElement; onClose: () => void }) {
  const { set } = useCoverStore(coverKey)
  const { toast } = useWS()
  const file = useRef<HTMLInputElement>(null)
  return (
    <Popover anchor={anchor} onClose={onClose} width={330}>
      <div className="ph">Gradients</div>
      <div className="xcovgrid">{GRADIENTS.map(g => <button key={g} style={{ background: g }} onClick={() => { onClose(); set(g) }} />)}</div>
      <div className="ph">Colours</div>
      <div className="xcovgrid">{COLORS.map(c => <button key={c} style={{ background: c }} onClick={() => { onClose(); set('color:' + c) }} />)}</div>
      <div className="mdiv" />
      <button className="mi" onClick={() => file.current?.click()}>🖼 Upload an image…</button>
      <input ref={file} type="file" accept="image/*" style={{ display: 'none' }} onChange={async e => {
        const f = e.target.files?.[0]; if (!f) return
        try {
          await api('PUT', `/covers/${encodeURIComponent(coverKey)}`, { data: await shrink(f) })
          onClose(); await set('image:' + Date.now())
        } catch { toast('That image couldn’t be used') }
      }} />
    </Popover>
  )
}

/** The cover band at the top of a page, with Change cover · Reposition · Remove on hover. */
export function Cover({ coverKey }: { coverKey: string }) {
  const { value, pos, set, setPos } = useCoverStore(coverKey)
  const [image, setImage] = useState<string | null>(null)
  const [anchor, open, close] = usePop()
  const [moving, setMoving] = useState<number | null>(null)
  const drag = useRef<{ y: number; start: number } | null>(null)

  useEffect(() => {
    if (!value.startsWith('image')) { setImage(null); return }
    api<{ data: string | null }>('GET', `/covers/${encodeURIComponent(coverKey)}`).then(r => setImage(r.data)).catch(() => setImage(null))
  }, [value, coverKey])

  if (!value) return null
  const y = moving ?? pos
  // Never mix the `background` shorthand with the image longhands: React clearing the
  // shorthand wipes the image.
  const style: React.CSSProperties = !value.startsWith('image')
    ? { background: value.startsWith('color:') ? value.slice(6) : value }
    : image
      ? { backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: `center ${y}%`, backgroundColor: 'var(--hover)' }
      : { backgroundColor: 'var(--hover)' }

  return (
    <div className={`cover ${moving !== null ? 'moving' : ''}`} style={style}
      onMouseDown={e => { if (moving === null) return; drag.current = { y: e.clientY, start: moving }; e.preventDefault() }}
      onMouseMove={e => { if (!drag.current) return; setMoving(Math.max(0, Math.min(100, drag.current.start - (e.clientY - drag.current.y) / 2))) }}
      onMouseUp={() => { drag.current = null }}>
      {moving !== null && <div className="xcovhint">Drag image to reposition</div>}
      <div className="cover-btns" style={moving !== null ? { display: 'flex' } : undefined}>
        {moving !== null ? <>
          <button onClick={() => { setPos(moving); setMoving(null) }}>Save position</button>
          <button onClick={() => setMoving(null)}>Cancel</button>
        </> : <>
          <button onClick={e => open(e.currentTarget)}>Change cover</button>
          {value.startsWith('image') && <button onClick={() => setMoving(pos)}>Reposition</button>}
          <button onClick={() => { set(''); if (value.startsWith('image')) api('DELETE', `/covers/${encodeURIComponent(coverKey)}`) }}>Remove</button>
        </>}
      </div>
      {anchor && <CoverPicker coverKey={coverKey} anchor={anchor} onClose={close} />}
    </div>
  )
}

/** "Add cover" in the hover tools above a title. */
export function AddCoverButton({ coverKey }: { coverKey: string }) {
  const { value, set } = useCoverStore(coverKey)
  if (value) return null
  return <button onClick={() => set(randomCover())}>🖼 Add cover</button>
}
