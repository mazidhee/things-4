import { useEffect, useRef } from 'react'

// Notion's agent "scrolling squiggle", rebuilt from the parameters in Notion's own code: a pen drawing loops
// that drift left as it goes, loop size and speed breathing slowly, only the last stretch of line kept (the tail).
const D = { width: 24, height: 16, tempo: 18, minLoop: 24, maxLoop: 32, acceleration: 0.3, tail: 72, stroke: 1.5, spacing: 1.3, modSpeed: 0.4, modPhase: 2, tempoMod: 10, accMod: 0.12 }

export function Squiggle({ color }: { color?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const W = D.width, H = D.height, dpr = 2
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.scale(dpr, dpr)
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = D.stroke
    ctx.strokeStyle = color ?? getComputedStyle(canvas).color
    const baseY = H / 2, dx = (W / 200) * 8 * D.spacing
    const minR = Math.min((D.minLoop / 100) * H, 0.45 * H), maxR = Math.min((D.maxLoop / 100) * H, 0.45 * H)
    const rBase = (minR + maxR) / 2, rVar = (maxR - minR) / 2
    const tailRads = Math.max(3, D.tail * Math.min(1, W / 200)), startOffset = 0.95 * W - maxR
    const at = (t: number) => {
      const r = Math.max(minR, rBase + rVar * (0.6 * Math.sin(0.2 * t) + 0.4 * Math.sin(0.1 * t + 1.1)))
      return { x: t * dx + r * Math.cos(t), y: baseY - r * Math.sin(t), t }
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const pts: Array<{ x: number; y: number; t: number }> = []
    let theta = 0, last = performance.now(), frame = 0
    const start = last
    const draw = () => {
      const from = theta - tailRads
      while (pts.length > 2 && pts[1].t < from) pts.shift()
      ctx.clearRect(0, 0, W, H)
      ctx.save(); ctx.translate(-(theta * dx - startOffset), 0)
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.stroke(); ctx.restore()
    }
    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1); last = now
      const m = Math.sin(2 * Math.PI * D.modSpeed * ((now - start) / 1000) + D.modPhase)
      const tempo = D.tempo + D.tempoMod * m, acc = D.acceleration + D.accMod * m
      for (let i = 0; i < 3; i++) { theta += ((Math.PI / Math.max(1, tempo)) * 60 * dt * (1 - acc * Math.sin(theta))) / 3; pts.push(at(theta)) }
      draw()
      frame = requestAnimationFrame(step)
    }
    if (still) { for (theta = 0; theta < tailRads; theta += 0.05) pts.push(at(theta)); draw(); return }
    for (theta = -tailRads; theta < 0; theta += 0.05) pts.push(at(theta))
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [color])
  return <canvas ref={ref} className="xsquiggle" style={{ width: D.width, height: D.height }} aria-hidden />
}
