// Notion's agent "scrolling squiggle": a pen drawing loops that drift left, loop size breathing slowly.
// Drawn once as an SVG path and moved with a CSS transform, so the compositor runs it: it stays smooth
// while the page is busy rendering a streaming reply (the old canvas redrew on the main thread every frame).
const W = 24, H = 16
const DX = (W / 200) * 8 * 1.3          // how far the pen drifts per radian
const PERIOD = 8 * Math.PI              // loop size repeats every 4 loops, so the scroll can wrap seamlessly
const SHIFT = PERIOD * DX           // 31.366px: chat.css @keyframes xsquig scrolls exactly this far
const minR = 0.24 * H, maxR = Math.min(0.32 * H, 0.45 * H)
const rBase = (minR + maxR) / 2, rVar = (maxR - minR) / 2

const PATH = (() => {
  const out: string[] = []
  const from = -2 * Math.PI, to = (W + SHIFT) / DX + 2 * Math.PI
  for (let t = from, i = 0; t <= to; t += 0.12, i++) {
    const r = rBase + rVar * Math.sin(t / 4)
    const x = t * DX + r * Math.cos(t), y = H / 2 - r * Math.sin(t)
    out.push(`${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`)
  }
  return out.join('')
})()

export function Squiggle({ color }: { color?: string }) {
  return (
    <span className="xsquiggle" style={{ width: W, height: H, color }} aria-hidden>
      <svg width={W + SHIFT + 16} height={H}>
        <path d={PATH} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}
