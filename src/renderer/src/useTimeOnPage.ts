// Records page opens and roughly how long each page is actually used.
// Time only counts while the window is focused and there was keyboard or mouse
// activity in the last minute, so a page left open overnight doesn't count.

import { useEffect, useRef } from 'react'
import { api } from './api'

const IDLE_AFTER = 60_000
const FLUSH_EVERY = 60_000
const TICK = 5_000

export function useTimeOnPage(pageId: string | null): void {
  const state = useRef({ pageId: null as string | null, ms: 0, lastActivity: Date.now() })

  // Count active time in small ticks.
  useEffect(() => {
    const touch = (): void => {
      state.current.lastActivity = Date.now()
    }
    const events = ['keydown', 'mousedown', 'mousemove', 'wheel', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    const tick = setInterval(() => {
      const s = state.current
      const active =
        document.hasFocus() &&
        document.visibilityState === 'visible' &&
        Date.now() - s.lastActivity < IDLE_AFTER
      if (s.pageId && active) s.ms += TICK
    }, TICK)
    const periodic = setInterval(() => flush(state.current), FLUSH_EVERY)
    const onUnload = (): void => flush(state.current)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch))
      clearInterval(tick)
      clearInterval(periodic)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [])

  // Page changes: send the time for the old page, record the open of the new one.
  useEffect(() => {
    flush(state.current)
    state.current.pageId = pageId
    state.current.lastActivity = Date.now()
    if (pageId) void api.logEvent('page_open', pageId)
  }, [pageId])
}

function flush(s: { pageId: string | null; ms: number }): void {
  if (s.pageId && s.ms >= 1000) void api.logEvent('page_time', s.pageId, { ms: s.ms })
  s.ms = 0
}
