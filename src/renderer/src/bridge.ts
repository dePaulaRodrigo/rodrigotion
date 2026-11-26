// A small shared store so editor blocks (which live inside BlockNote, outside
// React's normal prop flow) can read the page list and ask the app to open or
// create pages.

import { useSyncExternalStore } from 'react'
import type { PageSummary } from '@shared/types'

interface BridgeState {
  pages: PageSummary[]
  currentPageId: string | null
}

let state: BridgeState = { pages: [], currentPageId: null }
const listeners = new Set<() => void>()

export const bridge = {
  /** Set by App. */
  open: (_id: string): void => {},
  /** Set by App: creates a page inside `parentId` and returns its id (without opening it). */
  createPage: async (_parentId: string | null): Promise<string | null> => null,

  update(next: Partial<BridgeState>): void {
    state = { ...state, ...next }
    listeners.forEach((l) => l())
  },
  get(): BridgeState {
    return state
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
}

export function useBridge(): BridgeState {
  return useSyncExternalStore(bridge.subscribe, bridge.get)
}
