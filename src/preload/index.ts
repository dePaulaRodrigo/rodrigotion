// Gives the window a `window.rodrigotion` object with exactly the methods in
// src/shared/api.ts, and nothing else from Node or Electron.

import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS, type RodrigotionApi } from '@shared/api'

const api = Object.fromEntries(
  API_METHODS.map((method) => [
    method,
    (...args: unknown[]) => ipcRenderer.invoke('api', method, args)
  ])
) as unknown as RodrigotionApi

contextBridge.exposeInMainWorld('rodrigotion', api)
