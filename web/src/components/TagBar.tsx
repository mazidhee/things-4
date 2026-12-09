import type { Task } from '../lib/types'

/** Things' tag filter: "All" plus every tag used in the list. */
export function TagBar({ tasks, tag, onTag }: { tasks: Task[]; tag: string | null; onTag: (t: string | null) => void }) {
  const tags = [...new Set(tasks.flatMap(t => t.tags))].sort((a, b) => a.localeCompare(b))
  if (!tags.length) return null
  return (
    <div className="tbar">
      <button className={`vt ${tag ? '' : 'on'}`} onClick={() => onTag(null)}>All</button>
      {tags.map(t => <button key={t} className={`vt ${tag === t ? 'on' : ''}`} onClick={() => onTag(t)}>{t}</button>)}
    </div>
  )
}
