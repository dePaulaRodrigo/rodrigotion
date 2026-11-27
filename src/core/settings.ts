// settings.json in the data folder. Missing keys fall back to the defaults,
// so adding a new setting never breaks an existing file.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Settings } from '@shared/types'

export const DEFAULT_SETTINGS: Settings = {
  appearance: { theme: 'system', font: 'roboto', zoom: 1 },
  toolbar: { openOn: 'rightclick' },
  history: { days: 30 },
  trash: { days: 30 },
  backups: { location: null, dailyKeep: 14, weeklyKeep: 13 },
  stats: { recording: true, rawEventDays: 730 },
  claude: { enabled: true, defaultAccess: 'read' },
  browser: { enabled: false },
  pdf: { pageSize: 'A4', bodyPt: 11, headerText: '' }
}

export function loadSettings(file: string): Settings {
  let stored: unknown = {}
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      // A broken settings file shouldn't stop the app; keep a copy and use defaults.
      renameSync(file, `${file}.broken-${Date.now()}`)
      stored = {}
    }
  }
  const settings = merge(DEFAULT_SETTINGS, stored) as Settings
  saveSettings(file, settings)
  return settings
}

export function saveSettings(file: string, settings: Settings): void {
  // Write to a temporary file, then rename: the file is never half-written.
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', 'utf8')
  renameSync(tmp, file)
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Takes values from `stored` where they have the same type as the default. */
function merge(defaults: unknown, stored: unknown): unknown {
  if (isObject(defaults)) {
    const out: Record<string, unknown> = {}
    const src = isObject(stored) ? stored : {}
    for (const key of Object.keys(defaults)) out[key] = merge(defaults[key], src[key])
    return out
  }
  if (stored === undefined) return defaults
  if (defaults === null) return typeof stored === 'string' ? stored : null
  return typeof stored === typeof defaults ? stored : defaults
}
