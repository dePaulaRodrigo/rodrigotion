import type { RodrigotionApi, RodrigotionHost } from '@shared/api'

declare global {
  interface Window {
    rodrigotion: RodrigotionApi
    rodrigotionHost: RodrigotionHost
  }
}

/** Everything the window can ask the app to do. See src/shared/api.ts. */
export const api: RodrigotionApi = window.rodrigotion

/** Requests from the main process and news of Claude's changes (see RodrigotionHost). */
export const host: RodrigotionHost = window.rodrigotionHost

/** Turns "Error invoking remote method 'api': Error: X" into "X". */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
