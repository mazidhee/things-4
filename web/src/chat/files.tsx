import { useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { Icon } from '../components/Icon'
import { PLAIN, type Artifact, type Message } from './plain'

/*
 * Files in a chat: what you attached and what an agent made, as cards (images as previews), and a Files view
 * listing everything a chat produced. An agent's file reaches the chat two ways: attached to its message (an
 * artifact the engine serves), or saved on the Mac and named by its path in the reply. Opening goes through
 * Things 4 (POST /ui/open): Quick Look for a file on the Mac, the default app for a download.
 */
export type ChatFile = { key: string; name: string; kind: string; size?: number; url?: string; path?: string; image?: boolean; at: string; mine: boolean }

const EXT: Record<string, [string, string]> = {
  pdf: ['PDF', '#e5534b'], doc: ['DOC', '#2f6fdd'], docx: ['DOC', '#2f6fdd'], pages: ['DOC', '#2f6fdd'], md: ['MD', '#8b8b8b'], txt: ['TXT', '#8b8b8b'],
  xls: ['XLS', '#2f9a5b'], xlsx: ['XLS', '#2f9a5b'], csv: ['CSV', '#2f9a5b'], numbers: ['XLS', '#2f9a5b'],
  ppt: ['PPT', '#d4783a'], pptx: ['PPT', '#d4783a'], key: ['KEY', '#d4783a'],
  zip: ['ZIP', '#8b8b8b'], json: ['JSON', '#8b8b8b'], html: ['HTML', '#d4783a'], mp4: ['VID', '#8a63d2'], mov: ['VID', '#8a63d2'], mp3: ['AUD', '#8a63d2'], m4a: ['AUD', '#8a63d2'],
}
const IMAGE = /\.(png|jpe?g|gif|webp|heic)$/i
const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()
const kindOf = (name: string, mime?: string) => {
  const e = extOf(name)
  if (EXT[e]) return EXT[e][0]
  if (mime?.startsWith('image/') || IMAGE.test(name)) return 'IMG'
  return e ? e.toUpperCase().slice(0, 4) : 'FILE'
}
const WORDS: Record<string, string> = { PDF: 'PDF', DOC: 'Word document', XLS: 'Spreadsheet', CSV: 'Spreadsheet', PPT: 'Presentation', KEY: 'Keynote', MD: 'Markdown', TXT: 'Text', IMG: 'Image', ZIP: 'Archive', VID: 'Video', AUD: 'Audio', HTML: 'Web page', JSON: 'Data' }
const size = (n?: number) => (n === undefined ? '' : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

/** Paths an agent names in its reply: ~/… or /Users/… ending in a file type people open. */
const PATH = /(?:^|[\s(`"'])((?:~|\/Users\/[^/\s]+)\/[^\s`"')]+?\.(?:pdf|docx?|xlsx?|csv|pptx?|key|pages|numbers|md|txt|png|jpe?g|gif|webp|zip|html|mp4|mov|m4a|mp3))(?=$|[\s`"').,;:])/gi
export function pathsIn(text: string): string[] {
  return [...new Set([...text.matchAll(PATH)].map(m => m[1]))]
}

export function filesOf(m: Message): ChatFile[] {
  const mine = m.role === 'user'
  const fromArtifacts = (m.attachments ?? []).filter((a: Artifact) => a.url).map(a => ({
    key: a.id, name: a.name ?? 'File', kind: kindOf(a.name ?? '', a.mimeType), size: (a as Artifact & { size?: number }).size,
    url: a.url, image: !!a.mimeType?.startsWith('image/') || IMAGE.test(a.name ?? ''), at: m.createdAt, mine,
  }))
  const fromPaths = mine ? [] : pathsIn(m.text ?? '').map(p => ({
    key: p, name: p.split('/').pop() ?? p, kind: kindOf(p), path: p, image: IMAGE.test(p), at: m.createdAt, mine,
  }))
  return [...fromArtifacts, ...fromPaths]
}

async function open(f: ChatFile, reveal = false, toast?: (s: string) => void) {
  try {
    await api('POST', '/ui/open', f.path ? { path: f.path, reveal } : { url: PLAIN + f.url, name: f.name, reveal })
  } catch {
    if (f.url && !reveal) window.open(PLAIN + f.url, '_blank')
    else toast?.('Couldn’t open that file')
  }
}

export function FileCard({ f }: { f: ChatFile }) {
  const { toast } = useWS()
  const e = extOf(f.name)
  const color = EXT[e]?.[1] ?? '#8b8b8b'
  const where = f.path ? f.path.replace(/^\/Users\/[^/]+/, '~').split('/').slice(0, -1).join('/') : size(f.size)
  return (
    <div className="xfile" role="button" tabIndex={0} title={f.path ?? f.name} onClick={() => void open(f, false, toast)} onKeyDown={ev => { if (ev.key === 'Enter') void open(f, false, toast) }}>
      <span className="ic" style={{ background: color }}>{f.kind}</span>
      <span className="tt"><b>{f.name}</b><span>{[WORDS[f.kind] ?? f.kind, where].filter(Boolean).join(' · ')}</span></span>
      {f.path && <button className="act" title="Show in Finder" onClick={ev => { ev.stopPropagation(); void open(f, true, toast) }}><Icon name="open" size={13} /></button>}
    </div>
  )
}

/** The files under one message: images as a preview strip, everything else as cards. */
export function MessageFiles({ files }: { files: ChatFile[] }) {
  const { toast } = useWS()
  if (!files.length) return null
  const images = files.filter(f => f.image && f.url)
  const rest = files.filter(f => !(f.image && f.url))
  return (
    <div className="xfiles">
      {images.length > 0 && (
        <div className={`ximgs n${Math.min(images.length, 3)}`}>
          {images.slice(0, 6).map(f => <button key={f.key} className="ximg" title={f.name} onClick={() => void open(f, false, toast)}><img src={PLAIN + f.url} alt={f.name} loading="lazy" /></button>)}
        </div>
      )}
      {rest.map(f => <FileCard key={f.key} f={f} />)}
    </div>
  )
}

/** Everything a chat produced or was given, newest first: Made by the agent, and Yours. */
export function FilesView({ messages, agent, onClose }: { messages: Message[]; agent: string; onClose: () => void }) {
  const [tab, setTab] = useState<'made' | 'mine'>('made')
  const all = useMemo(() => messages.flatMap(filesOf).reverse(), [messages])
  const made = all.filter(f => !f.mine), mine = all.filter(f => f.mine)
  const list = tab === 'made' ? made : mine
  return (
    <div className="xfilesview">
      <div className="fh">
        <button className={tab === 'made' ? 'on' : ''} onClick={() => setTab('made')}>Made by {agent} <span>{made.length}</span></button>
        <button className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>Yours <span>{mine.length}</span></button>
        <span className="grow" />
        <button className="x" title="Back to the chat" onClick={onClose}><Icon name="close" size={13} /></button>
      </div>
      {list.length ? (
        <div className="fl">
          {list.map(f => (
            <div key={f.key + f.at} className="fr">
              <FileCard f={f} />
              <span className="when">{new Date(f.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
            </div>
          ))}
        </div>
      ) : <p className="empty">{tab === 'made' ? `Files ${agent} makes in this chat show here.` : 'Files you attach show here.'}</p>}
    </div>
  )
}
