import { api } from '../lib/api'

// Files in pages: images, video, audio, PDFs and other attachments dropped, pasted or picked in the
// editor are kept in Things 4's database (keyed by the SHA-256 of their bytes, like AFFiNE's blob
// storage) and served to the page as things-file://f/<hash>/<name>.

export const MAX_FILE = 50_000_000

const asDataURL = (file: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error ?? new Error('Couldn’t read the file'))
  r.readAsDataURL(file)
})

/** BlockNote's uploadFile: stores the file and returns the URL the block shows. */
export async function uploadFile(file: File): Promise<string> {
  if (file.size > MAX_FILE) throw new Error('Files can be up to 50 MB.')
  const data = await asDataURL(file)
  const made = await api<{ url: string }>('POST', '/files', { name: file.name || 'file', type: file.type, data })
  return made.url
}
