// Gives the window a `window.rodrigotion` object with exactly the methods in
// src/shared/api.ts, and nothing else from Node or Electron.

import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS, type RodrigotionApi, type RodrigotionHost } from '@shared/api'

const api = Object.fromEntries(
  API_METHODS.map((method) => [
    method,
    (...args: unknown[]) => ipcRenderer.invoke('api', method, args)
  ])
) as unknown as RodrigotionApi

contextBridge.exposeInMainWorld('rodrigotion', api)

// The main process asks the window to do a few things for the Claude connector
// (turn Markdown into blocks, save the open page) and tells it what Claude changed.
let handler: ((kind: string, payload: unknown) => Promise<unknown>) | null = null
ipcRenderer.on('main-request', (_event, req: { id: number; kind: string; payload: unknown }) => {
  const reply = (result: unknown, error?: string): void => ipcRenderer.send('main-reply', { id: req.id, result, error })
  if (!handler) return reply(undefined, 'The window is not ready yet.')
  handler(req.kind, req.payload).then(
    (result) => reply(result),
    (e: unknown) => reply(undefined, e instanceof Error ? e.message : String(e))
  )
})

const host: RodrigotionHost = {
  onRequest: (h) => {
    handler = h
  },
  onClaudeChanged: (listener) => {
    const fn = (_event: unknown, change: { pageIds: string[]; tree: boolean }): void => listener(change)
    ipcRenderer.on('claude-changed', fn)
    return () => ipcRenderer.removeListener('claude-changed', fn)
  },
  onImportProgress: (listener) => {
    const fn = (_event: unknown, p: { stage: 'unpacking' | 'reading'; done: number; total: number }): void => listener(p)
    ipcRenderer.on('import-progress', fn)
    return () => ipcRenderer.removeListener('import-progress', fn)
  },
  onZoom: (listener) => {
    const fn = (_event: unknown, zoom: number): void => listener(zoom)
    ipcRenderer.on('zoom', fn)
    return () => ipcRenderer.removeListener('zoom', fn)
  }
}

contextBridge.exposeInMainWorld('rodrigotionHost', host)
