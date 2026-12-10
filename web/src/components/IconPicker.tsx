import { useMemo, useRef, useState, type CSSProperties } from 'react'
import iconData from '../lib/iconData.json'
import emojiGroups from 'unicode-emoji-json/data-by-group.json'
import { Popover } from './Popover'

// Page icons, as in Notion: an emoji, a monochrome icon in a colour ("ph:<name>:<colour>"),
// or an uploaded image ("img:<data URL>"). IconGlyph draws any of them; IconPicker chooses one.

type IconRow = [name: string, group: string, tags: string, body: string]
const ICONS = (iconData as IconRow[]).filter(i => i[1] !== 'brands')
const BODY = new Map(ICONS.map(i => [i[0], i[3]]))

export const ICON_COLORS: { key: string; label: string; hex: string }[] = [
  { key: 'default', label: 'Default', hex: '' },
  { key: 'gray', label: 'Gray', hex: '#91918E' },
  { key: 'brown', label: 'Brown', hex: '#A27763' },
  { key: 'orange', label: 'Orange', hex: '#D9730D' },
  { key: 'yellow', label: 'Yellow', hex: '#CB912F' },
  { key: 'green', label: 'Green', hex: '#448361' },
  { key: 'blue', label: 'Blue', hex: '#2E7CD1' },
  { key: 'purple', label: 'Purple', hex: '#9065B0' },
  { key: 'pink', label: 'Pink', hex: '#C14C8A' },
  { key: 'red', label: 'Red', hex: '#D44C47' }
]
const colorHex = (key?: string) => ICON_COLORS.find(c => c.key === key)?.hex || 'currentColor'

/** True when an icon is safe to put into text (an emoji), not a drawn icon or an image. */
export const isEmojiIcon = (v?: string) => !!v && !v.startsWith('ph:') && !v.startsWith('img:')

export function IconGlyph({ icon, size = 18, style }: { icon?: string; size?: number; style?: CSSProperties }) {
  if (!icon) return null
  if (icon.startsWith('img:')) {
    return <img className="xglyph-img" src={icon.slice(4)} alt="" style={{ width: size, height: size, ...style }} />
  }
  if (icon.startsWith('ph:')) {
    const [, name, color] = icon.split(':')
    const body = BODY.get(name)
    if (!body) return null
    return <svg className="xglyph" width={size} height={size} viewBox="0 0 256 256" style={{ color: colorHex(color), ...style }}
      aria-hidden dangerouslySetInnerHTML={{ __html: body }} />
  }
  return <span className="xglyph-emoji" style={{ fontSize: size * 0.92, lineHeight: 1, ...style }}>{icon}</span>
}

const GROUP_LABEL: Record<string, string> = {
  people: 'People', 'office & editing': 'Office & editing', communication: 'Communication', 'math & finance': 'Finance',
  'maps & travel': 'Places & travel', 'weather & nature': 'Nature', 'system & devices': 'Devices', design: 'Design',
  'technology & development': 'Development', media: 'Media', commerce: 'Shopping', games: 'Games & sport', time: 'Time',
  'health & wellness': 'Health', education: 'Education', arrows: 'Arrows', 'security & warnings': 'Security', other: 'Other'
}
const GROUP_ORDER = ['people', 'office & editing', 'communication', 'math & finance', 'education', 'time', 'technology & development',
  'system & devices', 'media', 'design', 'maps & travel', 'weather & nature', 'health & wellness', 'games', 'commerce', 'security & warnings', 'arrows', 'other']

type EmojiGroup = { name: string; slug: string; emojis: { emoji: string; name: string; skin_tone_support?: boolean }[] }

/** Notion's icon menu: Emoji / Icons / Upload tabs, Remove, a filter, shuffle, and a colour for icons. */
export function IconPicker({ anchor, value, onPick, onClose }: { anchor: HTMLElement; value?: string; onPick: (v: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'emoji' | 'icons' | 'upload'>(value?.startsWith('ph:') ? 'icons' : value?.startsWith('img:') ? 'upload' : 'emoji')
  const [q, setQ] = useState('')
  const [color, setColor] = useState(value?.startsWith('ph:') ? value.split(':')[2] ?? 'default' : 'default')
  const [colorsOpen, setColorsOpen] = useState(false)
  const [drag, setDrag] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const query = q.trim().toLowerCase()

  const emoji = useMemo(() => (emojiGroups as EmojiGroup[])
    .filter(g => g.slug !== 'component')
    .map(g => ({ label: g.name, items: g.emojis.filter(e => !query || e.name.includes(query)) }))
    .filter(g => g.items.length), [query])
  const icons = useMemo(() => {
    const words = query.split(/\s+/).filter(Boolean)
    const hits = ICONS.filter(i => words.every(w => i[0].includes(w) || i[2].includes(w)))
    return GROUP_ORDER.map(g => ({ key: g, label: GROUP_LABEL[g] ?? g, items: hits.filter(i => i[1] === g) })).filter(g => g.items.length)
  }, [query])

  const pick = (v: string) => { onPick(v); onClose() }
  const shuffle = () => {
    if (tab === 'icons') { const all = icons.flatMap(g => g.items); const i = all[Math.floor(Math.random() * all.length)]; if (i) pick(`ph:${i[0]}:${color}`) }
    else { const all = emoji.flatMap(g => g.items); const e = all[Math.floor(Math.random() * all.length)]; if (e) pick(e.emoji) }
  }
  const upload = (file?: File | null) => {
    if (!file || !file.type.startsWith('image/')) return
    const img = new Image()
    img.onload = () => {
      // Kept small: fits in 128px, transparency kept (a logo stays a logo).
      const scale = Math.min(1, 128 / Math.max(img.width, img.height))
      const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(img.src)
      pick('img:' + c.toDataURL('image/png'))
    }
    img.src = URL.createObjectURL(file)
  }

  return (
    <Popover anchor={anchor} onClose={onClose} width={408}>
      <div className="xip">
        <div className="xip-tabs">
          {(['emoji', 'icons', 'upload'] as const).map(t => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); scroller.current?.scrollTo(0, 0) }}>{t === 'emoji' ? 'Emoji' : t === 'icons' ? 'Icons' : 'Upload'}</button>
          ))}
          <span className="grow" />
          {value && <button className="rm" onClick={() => pick('')}>Remove</button>}
        </div>
        {tab !== 'upload' && (
          <div className="xip-bar">
            <label className="xip-filter">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              <input autoFocus value={q} placeholder="Filter…" onChange={e => setQ(e.target.value)} />
            </label>
            <button className="xip-sq" title="Random" onClick={shuffle}>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d="M2 4h2.5c1.4 0 2.2.6 3 1.8l1.9 3.4c.8 1.2 1.6 1.8 3 1.8H14M2 12h2.5c1 0 1.7-.3 2.3-1M14 5h-1.6c-1 0-1.7.3-2.3 1M12 3l2 2-2 2M12 9l2 2-2 2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            {tab === 'icons' && (
              <span className="xip-colorwrap">
                <button className="xip-sq" title="Colour" onClick={() => setColorsOpen(o => !o)}><span className="dot" style={{ background: color === 'default' ? 'var(--fg2)' : colorHex(color) }} /></button>
                {colorsOpen && (
                  <div className="xip-colors">
                    {ICON_COLORS.map(c => (
                      <button key={c.key} title={c.label} className={color === c.key ? 'on' : ''} onClick={() => { setColor(c.key); setColorsOpen(false) }}>
                        <span className="dot" style={{ background: c.hex || 'var(--fg2)' }} />
                      </button>
                    ))}
                  </div>
                )}
              </span>
            )}
          </div>
        )}
        <div className="xip-body" ref={scroller}>
          {tab === 'emoji' && (emoji.length ? emoji.map(g => (
            <div key={g.label}>
              <div className="xip-h">{g.label}</div>
              <div className="xip-grid">
                {g.items.map(e => <button key={e.emoji} title={e.name} className="em" onClick={() => pick(e.emoji)}>{e.emoji}</button>)}
              </div>
            </div>
          )) : <div className="xip-none">No emoji match “{q}”.</div>)}
          {tab === 'icons' && (icons.length ? icons.map(g => (
            <div key={g.key}>
              <div className="xip-h">{g.label}</div>
              <div className="xip-grid">
                {g.items.map(i => (
                  <button key={i[0]} title={i[0].replace(/-/g, ' ')} className="ic" onClick={() => pick(`ph:${i[0]}:${color}`)}>
                    <svg width="20" height="20" viewBox="0 0 256 256" style={{ color: color === 'default' ? 'var(--fg2)' : colorHex(color) }} aria-hidden dangerouslySetInnerHTML={{ __html: i[3] }} />
                  </button>
                ))}
              </div>
            </div>
          )) : <div className="xip-none">No icons match “{q}”.</div>)}
          {tab === 'upload' && (
            <div className={`xip-drop ${drag ? 'on' : ''}`}
              onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
              onDrop={e => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files[0]) }}
              onPaste={e => upload([...e.clipboardData.files][0])} tabIndex={0}>
              <label className="xip-upbtn">Upload an image<input type="file" accept="image/*" onChange={e => upload(e.target.files?.[0])} /></label>
              <div className="hint">or drop or paste one here. A logo with a transparent background works best.</div>
              {value?.startsWith('img:') && <div className="cur"><IconGlyph icon={value} size={48} /></div>}
            </div>
          )}
        </div>
      </div>
    </Popover>
  )
}
