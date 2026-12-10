import { api } from './api'
import type { Workspace } from './context'

export type Step = 'todo' | 'page' | 'talked' | 'calendar'
type Onboarding = { state?: 'on' | 'done'; talked?: boolean }

export const onboardingOf = (ws: Pick<Workspace, 'state'>): Onboarding => (ws.state.meta.onboarding as Onboarding | undefined) ?? {}

/** Remembers a getting-started step that can't be read from the workspace (talking to an agent). */
export function markOnboarding(ws: Pick<Workspace, 'state' | 'refresh'>, step: 'talked') {
  const o = onboardingOf(ws)
  if (o.state !== 'on' || o[step]) return
  void api('PATCH', '/ui/meta', { onboarding: { ...o, [step]: true } }).then(() => ws.refresh()).catch(() => {})
}
