import type { UIState } from './types'

// Emoji icons for areas and projects, like Notion pages. You pick one by clicking a page's
// icon; until then there is none.
const GUESSES: [RegExp, string][] = [
  [/work|job|office|career/i, '💼'], [/personal|life|home|family/i, '🏡'], [/learn|study|course|school|uni/i, '📚'],
  [/writ|blog|essay|journal/i, '✍️'], [/dev|code|app|build|engineer|things/i, '💻'], [/bank|recon|finance|money|budget|tax/i, '🏦'],
  [/metabase|dashboard|analytics|report|metric|data/i, '📊'], [/health|gym|workout|run|fitness/i, '🏃'], [/focus|log|track/i, '⏱️'],
  [/design|ui|ux/i, '🎨'], [/travel|trip/i, '✈️'], [/read|book/i, '📖'], [/idea/i, '💡'], [/apply|application|interview|cv|resume/i, '🧑‍💼'],
  [/shop|grocer|errand/i, '🛒'], [/music/i, '🎵'], [/research/i, '🔬'], [/project/i, '📁']
]

export function guessIcon(title: string, fallback: string): string {
  return GUESSES.find(([re]) => re.test(title))?.[1] ?? fallback
}

export function iconFor(state: UIState, id: string, title: string, kind: 'area' | 'project'): string {
  const chosen = (state.meta?.icons as Record<string, string> | undefined)?.[id]
  // No icon chosen means no icon: the sidebar shows a faint outline instead of a guessed emoji.
  void title; void kind
  return chosen ?? ''
}

export function favorites(state: UIState): string[] {
  return (state.meta?.favorites as string[] | undefined) ?? []
}

export const EMOJI_CHOICES = ['📄', '📁', '💼', '🏡', '📚', '✍️', '💻', '🏦', '📊', '🏃', '⏱️', '🎨', '✈️', '📖', '💡', '🧑‍💼', '🛒', '🎵', '🔬', '🚀', '🎯', '🧠', '⭐️', '🔥', '🌱', '🛠️', '📈', '📝', '🧾', '💬', '📦', '🗂️', '🧪', '🏠', '❤️', '🎓']
