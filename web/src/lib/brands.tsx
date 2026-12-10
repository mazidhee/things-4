import { siClaude, siGithubcopilot, siGooglegemini } from 'simple-icons'
import iconData from './iconData.json'

// The real marks of the companies behind each coding agent, so you can tell them apart at a
// glance: Claude's starburst, OpenAI's knot (Codex), GitHub Copilot's face, Gemini's spark.
// Simple Icons (CC0) for Claude, Copilot and Gemini; Phosphor's OpenAI mark (MIT) for Codex.

export interface BrandLogo { viewBox: string; body: string; color: string }

const OPENAI = (iconData as [string, string, string, string][]).find(i => i[0] === 'open-ai-logo')?.[3] ?? ''

export const BRAND: Record<string, BrandLogo> = {
  'Claude Code': { viewBox: '0 0 24 24', body: `<path d="${siClaude.path}"/>`, color: '#D97757' },
  Codex: { viewBox: '0 0 256 256', body: OPENAI, color: 'currentColor' },
  Copilot: { viewBox: '0 0 24 24', body: `<path d="${siGithubcopilot.path}"/>`, color: 'currentColor' },
  Gemini: { viewBox: '0 0 24 24', body: `<defs><linearGradient id="gem" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#1C7DFF"/><stop offset=".52" stop-color="#9168C0"/><stop offset="1" stop-color="#E8707E"/></linearGradient></defs><path fill="url(#gem)" d="${siGooglegemini.path}"/>`, color: '#8E75B2' }
}

/** Model accounts in the chat's model menu use the same marks. */
export const PROVIDER_BRAND: Record<string, string> = { anthropic: 'Claude Code', google: 'Gemini', openai: 'Codex', 'github-copilot': 'Copilot' }

export function BrandMark({ name, size = 14 }: { name: string; size?: number }) {
  const b = BRAND[name]
  if (!b) return null
  return <svg width={size} height={size} viewBox={b.viewBox} style={{ color: b.color, fill: 'currentColor', flex: 'none' }} aria-label={name} dangerouslySetInnerHTML={{ __html: b.body }} />
}
