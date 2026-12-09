import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import type { UIState } from './types'

/** The whole workspace, refetched whenever the app says something changed. */
export function useWorkspace() {
  const [state, setState] = useState<UIState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef(false)
  const again = useRef(false)

  const refresh = useCallback(async () => {
    if (inflight.current) { again.current = true; return }
    inflight.current = true
    try {
      setState(await api<UIState>('GET', '/ui/state'))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      inflight.current = false
      if (again.current) { again.current = false; refresh() }
    }
  }, [])

  useEffect(() => {
    refresh()
    window.__thingsChanged = refresh
    // In a browser there's no push from the app; poll gently instead.
    const timer = window.webkit?.messageHandlers?.things ? undefined : setInterval(refresh, 4000)
    return () => { window.__thingsChanged = undefined; if (timer) clearInterval(timer) }
  }, [refresh])

  return { state, error, refresh }
}
