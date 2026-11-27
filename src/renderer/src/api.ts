import type { RodrigotionApi, RodrigotionHost } from '@shared/api'
import { IN_BROWSER, browserApi } from './browserApi'

export { IN_BROWSER }

declare global {
  interface Window {
    rodrigotion: RodrigotionApi
    rodrigotionHost: RodrigotionHost
  }
}

// In the app window these come from the preload script; in a browser tab, from
// the local web server (browserApi.ts).
const inTab = IN_BROWSER ? browserApi() : null

/** Everything the window can ask the app to do. See src/shared/api.ts. */
export const api: RodrigotionApi = inTab ? inTab.api : window.rodrigotion

/** Requests from the main process and news of Claude's (and the other window's) changes. */
export const host: RodrigotionHost = inTab ? inTab.host : window.rodrigotionHost

/** Turns "Error invoking remote method 'api': Error: X" into "X". */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
