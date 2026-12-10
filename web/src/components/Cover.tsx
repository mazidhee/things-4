import { useEffect, useRef, useState } from 'react'
import { deferDelete, offerUndo } from '../lib/undo'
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

/** Public-domain image collections, as in Notion's cover gallery (no keys needed; only these
 *  generic search words leave the Mac). Each gives a dozen pictures; a cover stores the image URL. */
type Pic = { thumb: string; full: string; title: string }
const SOURCES: Record<string, { label: string; load: () => Promise<Pic[]> }> = {
  nasa: { label: 'NASA', load: () => nasa('nebula') },
  webb: { label: 'James Webb', load: () => nasa('James Webb Space Telescope') },
  museum: { label: 'Museum', load: () => cma('landscape', 'Painting') },
  prints: { label: 'Japanese prints', load: () => cma('Hokusai') },
  paintings: { label: 'Impressionism', load: () => cma('Monet') }
}
async function nasa(q: string): Promise<Pic[]> {
  const r = await (await fetch(`https://images-api.nasa.gov/search?media_type=image&q=${encodeURIComponent(q)}`)).json()
  return (r.collection?.items ?? []).slice(0, 12).map((it: { links?: { href: string }[]; data?: { title: string }[] }) => {
    const href = it.links?.[0]?.href ?? ''
    return { thumb: href, full: href.replace(/~thumb\.jpg$/, '~large.jpg'), title: it.data?.[0]?.title ?? '' }
  }).filter((p: Pic) => p.thumb)
}
/** The Cleveland Museum of Art's open access (CC0) collection. */
async function cma(q: string, type?: string): Promise<Pic[]> {
  const r = await (await fetch(`https://openaccess-api.clevelandart.org/api/artworks/?q=${encodeURIComponent(q)}&has_image=1&cc0=1&limit=16${type ? `&type=${encodeURIComponent(type)}` : ''}`)).json()
  return (r.data ?? []).filter((a: { images?: { web?: { url: string } } }) => a.images?.web?.url).slice(0, 12)
    .map((a: { title: string; images: { web: { url: string }; print?: { url: string } } }) => ({ thumb: a.images.web.url, full: a.images.print?.url ?? a.images.web.url, title: a.title }))
}
const loaded: Record<string, Pic[]> = {}

/** Saves an image file as this page's cover (shrunk, kept on this Mac). */
export async function uploadCover(coverKey: string, f: File) {
  await api('PUT', `/covers/${encodeURIComponent(coverKey)}`, { data: await shrink(f) })
}

export function CoverPicker({ coverKey, anchor, onClose }: { coverKey: string; anchor: HTMLElement; onClose: () => void }) {
  const { set } = useCoverStore(coverKey)
  const { toast } = useWS()
  const file = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState('gallery')
  const [pics, setPics] = useState<Pic[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [over, setOver] = useState(false)
  const use = async (f: File) => {
    if (!f.type.startsWith('image/')) { toast('That isn’t an image'); return }
    try { await uploadCover(coverKey, f); onClose(); await set('image:' + Date.now()) } catch { toast('That image couldn’t be used') }
  }
  useEffect(() => {
    if (tab === 'gallery' || tab === 'upload') return
    if (loaded[tab]) { setPics(loaded[tab]); return }
    setPics(null); setFailed(false)
    SOURCES[tab].load().then(p => { loaded[tab] = p; setPics(p) }, () => setFailed(true))
  }, [tab])
  return (
    <Popover anchor={anchor} onClose={onClose} width={500}>
      <div className="xcov-tabs">
        {[['gallery', 'Gallery'], ...Object.entries(SOURCES).map(([k, v]) => [k, v.label]), ['upload', 'Upload']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
        <span className="grow" />
        <button onClick={() => { onClose(); set('') }}>Remove</button>
      </div>
      <div className="xcov-body">
        {tab === 'gallery' && (<>
          <div className="ph">Gradients</div>
          <div className="xcovgrid">{GRADIENTS.map(g => <button key={g} style={{ background: g }} onClick={() => { onClose(); set(g) }} />)}</div>
          <div className="ph">Colours</div>
          <div className="xcovgrid">{COLORS.map(c => <button key={c} style={{ background: c }} onClick={() => { onClose(); set('color:' + c) }} />)}</div>
        </>)}
        {tab !== 'gallery' && tab !== 'upload' && (
          failed ? <div className="xcov-none">Couldn’t reach {SOURCES[tab].label}. Check your connection.</div>
            : !pics ? <div className="xcov-none">Loading {SOURCES[tab].label}…</div>
            : <div className="xcov-pics">{pics.map(p => (
              <button key={p.thumb} title={p.title} onClick={() => { onClose(); set('url:' + p.full) }}><img src={p.thumb} alt="" loading="lazy" /></button>
            ))}</div>
        )}
        {tab === 'upload' && (
          <div className={`xcov-up ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) use(f) }}>
            <button className="xs-btn pri" onClick={() => file.current?.click()}>Upload an image</button>
            <div className="xcov-none">or drop one here. Shrunk to 1800px wide and kept on this Mac.</div>
          </div>
        )}
      </div>
      <input ref={file} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) use(f) }} />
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
  const [over, setOver] = useState(false)
  const { toast } = useWS()

  useEffect(() => {
    if (!value.startsWith('image')) { setImage(null); return }
    api<{ data: string | null }>('GET', `/covers/${encodeURIComponent(coverKey)}`).then(r => setImage(r.data)).catch(() => setImage(null))
  }, [value, coverKey])

  if (!value) return null
  const y = moving ?? pos
  // Never mix the `background` shorthand with the image longhands: React clearing the
  // shorthand wipes the image.
  const style: React.CSSProperties = value.startsWith('url:')
    ? { backgroundImage: `url(${value.slice(4)})`, backgroundSize: 'cover', backgroundPosition: `center ${y}%`, backgroundColor: 'var(--hover)' }
    : !value.startsWith('image')
    ? { background: value.startsWith('color:') ? value.slice(6) : value }
    : image
      ? { backgroundImage: `url(${image})`, backgroundSize: 'cover', backgroundPosition: `center ${y}%`, backgroundColor: 'var(--hover)' }
      : { backgroundColor: 'var(--hover)' }

  return (
    <div className={`cover ${moving !== null ? 'moving' : ''} ${over ? 'over' : ''}`} style={style}
      onMouseDown={e => {
        if (moving === null || (e.target as HTMLElement).closest('button')) return
        drag.current = { y: e.clientY, start: moving }; e.preventDefault()
        // Followed on the window, so the drag keeps going when the pointer leaves the band.
        const move = (ev: MouseEvent) => { if (drag.current) setMoving(Math.max(0, Math.min(100, drag.current.start - (ev.clientY - drag.current.y) / 2))) }
        const up = () => { drag.current = null; window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
        window.addEventListener('mousemove', move); window.addEventListener('mouseup', up)
      }}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={async e => {
        const f = e.dataTransfer.files[0]; setOver(false); if (!f) return
        e.preventDefault()
        if (!f.type.startsWith('image/')) { toast('That isn’t an image'); return }
        try { await uploadCover(coverKey, f); await set('image:' + Date.now()) } catch { toast('That image couldn’t be used') }
      }}>
      {over && <div className="xcovhint">Drop to use as the cover</div>}
      {moving !== null && <div className="xcovhint">Drag image to reposition</div>}
      <div className="cover-btns" style={moving !== null ? { display: 'flex' } : undefined}>
        {moving !== null ? <>
          <button onClick={() => { setPos(moving); setMoving(null) }}>Save position</button>
          <button onClick={() => setMoving(null)}>Cancel</button>
        </> : <>
          <button onClick={e => open(e.currentTarget)}>Change cover</button>
          {(value.startsWith('image') || value.startsWith('url:')) && <button onClick={() => setMoving(pos)}>Reposition</button>}
          <button onClick={() => {
            // Removed at once with Undo; an uploaded image is only deleted once Undo has gone.
            const was = value
            void set('')
            if (was.startsWith('image')) deferDelete({ toast }, 'Removed the cover', g => { if (!g) void set(was) }, () => api('DELETE', `/covers/${encodeURIComponent(coverKey)}`))
            else offerUndo({ toast }, 'Removed the cover', () => set(was))
          }}>Remove</button>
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
