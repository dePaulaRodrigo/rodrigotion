// A small shared store so editor blocks (which live inside BlockNote, outside
// React's normal prop flow) can read the page list and ask the app to open or
// create pages.

import { useSyncExternalStore } from 'react'

let dataVersion = 0
const dataListeners = new Set<() => void>()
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
  /** Set by App: shows an error message. */
  error: (_message: string): void => {},
  /** Set by App: exports several pages as PDFs into one folder. */
  exportPdfs: (_ids: string[], _variant: 'student' | 'teacher'): void => {},
  /** Set by App: opens a page and reloads it from disk (its body changed elsewhere). */
  reloadPage: (_id: string): void => {},
  /** Set by PageView: saves what is being typed on the open page, if it is one of `ids`. */
  flushEditor: async (_ids: string[]): Promise<void> => {},
  /** Set by App: creates a page inside `parentId` and returns its id (without opening it). */
  createPage: async (_parentId: string | null): Promise<string | null> => null,

  /** Something in a database changed: views showing data reload. */
  dataChanged(): void {
    dataVersion++
    dataListeners.forEach((l) => l())
  },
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

/** A number that goes up whenever database data changes. */
export function useDataVersion(): number {
  return useSyncExternalStore(
    (l) => {
      dataListeners.add(l)
      return () => dataListeners.delete(l)
    },
    () => dataVersion
  )
}
