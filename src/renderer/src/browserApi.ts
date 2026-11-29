// When Rubicon runs in a browser tab (not the app window), there is no
// window.rodrigotion from the preload script. This file makes one that sends
// the same requests to the app's local web server (src/main/webServer.ts).
//
// A few things work differently in a tab:
// - images and audio: stored pages say rodrigotion-file://file/<name>, which
//   only the app window can open; here they become <this address>/files/<name>
//   on the way in, and are turned back on the way out, so pages stay the same;
// - importing uses the browser's own file picker;
// - a PDF is made with the browser's print dialog ("Save as PDF");
// - zoom is the browser's own (Ctrl + / Ctrl −);
// - news of changes made elsewhere (the window, Claude) arrives as server-sent events.

import { API_METHODS, type RodrigotionApi, type RodrigotionHost } from '@shared/api'
import { decodeWire, encodeWire } from '@shared/wire'
import type { ImportedDoc } from '@shared/types'

export const IN_BROWSER = typeof window !== 'undefined' && !window.rodrigotion

const APP_FILES = 'rodrigotion-file://file/'
const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36)

async function call(method: string, args: unknown[]): Promise<unknown> {
  const tabFiles = `${location.origin}/files/`
  let res: Response
  try {
    const body = encodeWire(args).split(tabFiles).join(APP_FILES)
    res = await fetch(`/api/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Rodrigotion': '1', 'X-Rodrigotion-Client': clientId },
      body,
      // Lets a save started as the tab closes still arrive (browsers allow
      // this for requests under 64 KB).
      keepalive: body.length < 60_000
    })
  } catch {
    throw new Error('Rubicon is closed. Open the app, then reload this tab.')
  }
  if (res.status === 401) throw new Error('This tab lost its pass. In the app, choose "Open in browser" again.')
  if (!res.ok) throw new Error(await res.text())
  const answer = decodeWire<{ result?: unknown; error?: string }>((await res.text()).split(APP_FILES).join(tabFiles))
  if (answer.error) throw new Error(answer.error)
  return answer.result
}

/** The browser's file picker; resolves with the chosen files (empty if cancelled). */
function pickFiles(accept: string, folder = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = accept
    if (folder) input.webkitdirectory = true
    input.addEventListener('change', () => resolve([...(input.files ?? [])]), { once: true })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
}

function makeApi(): RodrigotionApi {
  const api = Object.fromEntries(API_METHODS.map((m) => [m, (...args: unknown[]) => call(m, args)])) as unknown as RodrigotionApi
  return {
    ...api,
    pickImportFiles: async (): Promise<ImportedDoc[]> => {
      const files = await pickFiles('.md,.markdown,.html,.htm,.csv,.pdf,.zip')
      if (files.length === 0) return []
      const read = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))
      return api.importFiles(read)
    },
    pickImportFolder: async (): Promise<ImportedDoc[]> => {
      const files = await pickFiles('', true)
      if (files.length === 0) return []
      // Paths starting with the chosen folder's name, as in the app window: the
      // import lands in one page named after the folder.
      const read = await Promise.all(files.map(async (f) => ({ name: f.webkitRelativePath || f.name, data: new Uint8Array(await f.arrayBuffer()) })))
      return api.importFiles(read)
    },
    exportWorkspace: async () => {
      throw new Error('Exporting the whole workspace works in the app window.')
    },
    restoreWorkspace: async () => {
      throw new Error('Restoring works in the app window.')
    },
    // The browser's print dialog, laid out by the same print styles. Its
    // "Save as PDF" choice makes the file.
    exportPdf: async (pageId, variant, folder) => {
      if (folder) throw new Error('Exporting several PDFs at once works in the app window.')
      window.print()
      void api.logEvent('pdf_export', pageId, { variant, browser: true })
      return null
    },
    pickFolder: async () => {
      throw new Error('Exporting several PDFs at once works in the app window.')
    },
    zoom: async () => {
      throw new Error('In the browser, zoom with Ctrl + and Ctrl − (Ctrl 0 for 100%).')
    },
    openInBrowser: async () => {
      throw new Error('This is the browser already.')
    }
  }
}

function makeHost(): RodrigotionHost {
  let source: EventSource | null = null
  const listeners = new Set<(change: { pageIds: string[]; tree: boolean }) => void>()
  const connect = (): void => {
    if (source) return
    source = new EventSource(`/api/events?client=${clientId}`)
    source.addEventListener('changed', (e) => {
      const change = JSON.parse((e as MessageEvent<string>).data) as { pageIds: string[]; tree: boolean }
      listeners.forEach((l) => l(change))
    })
  }
  return {
    // The main process only asks the app window (Claude's Markdown, saving first).
    onRequest: () => undefined,
    onClaudeChanged: (listener) => {
      listeners.add(listener)
      connect()
      return () => listeners.delete(listener)
    },
    onZoom: () => () => undefined,
    onImportProgress: () => () => undefined
  }
}

export function browserApi(): { api: RodrigotionApi; host: RodrigotionHost } {
  return { api: makeApi(), host: makeHost() }
}
