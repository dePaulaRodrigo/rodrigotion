// Automatic backups: one copy a day (kept 14 days) and one a week (kept ~3 months).
// Each backup is a folder with a consistent copy of the database, the files
// folder and settings.json, so restoring is just copying the folder back.

import { backup, type DatabaseSync } from 'node:sqlite'
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BackupInfo } from '@shared/types'
import { localDay } from './events'

export class Backups {
  constructor(
    private db: DatabaseSync,
    private dataDir: string,
    private location: () => string,
    private keep: () => { daily: number; weekly: number },
    private now: () => number
  ) {}

  /** Makes today's and this week's backup if they don't exist yet. */
  async runIfDue(): Promise<BackupInfo[]> {
    const made: BackupInfo[] = []
    const t = this.now()
    const daily = localDay(t)
    if (!existsSync(join(this.location(), 'daily', daily))) {
      made.push(await this.make('daily', daily))
    }
    const weekly = isoWeek(t)
    if (!existsSync(join(this.location(), 'weekly', weekly))) {
      made.push(await this.make('weekly', weekly))
    }
    this.prune()
    this.shareOldCopies()
    return made
  }

  /**
   * Backups made before v0.7.4 hold their own copy of every picture. Where a
   * copy is the same stored file as the data folder's (same name, so the same
   * bytes), swap it for a link to it: the backup stays complete and the space
   * comes back. Returns how many copies were swapped.
   */
  shareOldCopies(): number {
    const filesDir = join(this.dataDir, 'files')
    if (!existsSync(filesDir)) return 0
    let swapped = 0
    for (const b of this.list()) {
      const dir = join(b.path, 'files')
      if (!existsSync(dir)) continue
      for (const name of readdirSync(dir)) {
        const copy = join(dir, name)
        const original = join(filesDir, name)
        try {
          if (!existsSync(original)) continue
          const a = statSync(copy)
          const o = statSync(original)
          if (!a.isFile() || a.ino === o.ino || a.size !== o.size) continue
          const tmp = `${copy}.linking`
          rmSync(tmp, { force: true })
          linkSync(original, tmp)
          renameSync(tmp, copy)
          swapped++
        } catch {
          // Another drive, or not allowed: keep the copy as it is.
        }
      }
    }
    return swapped
  }

  /** A manual backup, kept alongside the daily ones. */
  async manual(): Promise<BackupInfo> {
    const t = new Date(this.now())
    const stamp = `${localDay(t.getTime())}_${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`
    const info = await this.make('daily', stamp)
    this.prune()
    return info
  }

  list(): BackupInfo[] {
    const out: BackupInfo[] = []
    for (const kind of ['daily', 'weekly'] as const) {
      const dir = join(this.location(), kind)
      if (!existsSync(dir)) continue
      for (const name of readdirSync(dir)) {
        if (name.startsWith('.')) continue
        const path = join(dir, name)
        out.push({ kind, name, path, createdAt: statSync(path).mtimeMs })
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  private async make(kind: 'daily' | 'weekly', name: string): Promise<BackupInfo> {
    const parent = join(this.location(), kind)
    mkdirSync(parent, { recursive: true })
    const final = join(parent, name)
    // Build in a hidden folder and rename at the end, so a half-made backup never
    // looks like a real one.
    const tmp = join(parent, `.${name}.partial`)
    rmSync(tmp, { recursive: true, force: true })
    mkdirSync(tmp, { recursive: true })
    await backup(this.db, join(tmp, 'workspace.db'))
    const files = join(this.dataDir, 'files')
    if (existsSync(files)) this.copyFiles(files, join(tmp, 'files'))
    const settings = join(this.dataDir, 'settings.json')
    if (existsSync(settings)) cpSync(settings, join(tmp, 'settings.json'))
    rmSync(final, { recursive: true, force: true })
    renameSync(tmp, final)
    return { kind, name, path: final, createdAt: this.now() }
  }

  /**
   * Puts every stored file in a backup without copying it each time. Stored
   * files never change (each is named after a fingerprint of its bytes), so a
   * backup can share the file on disk with the data folder (a hard link): each
   * backup still holds the full set, but each picture takes space once. On
   * another drive, where links can't reach, a file already in an earlier
   * backup is linked from there, and only new files are copied.
   */
  private copyFiles(from: string, to: string): void {
    mkdirSync(to, { recursive: true })
    const earlier = this.list().map((b) => join(b.path, 'files'))
    for (const name of readdirSync(from)) {
      if (name.startsWith('.') || name.endsWith('.partial')) continue
      const src = join(from, name)
      const dest = join(to, name)
      if (!statSync(src).isFile()) continue
      try {
        linkSync(src, dest)
        continue
      } catch {
        /* another drive, or links not allowed: try an earlier backup */
      }
      const prev = earlier.map((dir) => join(dir, name)).find((p) => existsSync(p))
      if (prev) {
        try {
          linkSync(prev, dest)
          continue
        } catch {
          /* copy below */
        }
      }
      copyFileSync(src, dest)
    }
  }

  private prune(): void {
    const keep = this.keep()
    for (const kind of ['daily', 'weekly'] as const) {
      const limit = kind === 'daily' ? keep.daily : keep.weekly
      const items = this.list().filter((b) => b.kind === kind)
      // Names sort by date, newest last; remove the oldest beyond the limit.
      const sorted = items.sort((a, b) => a.name.localeCompare(b.name))
      for (const old of sorted.slice(0, Math.max(0, sorted.length - limit))) {
        rmSync(old.path, { recursive: true, force: true })
      }
    }
  }
}

/** ISO week label such as 2026-W48. */
export function isoWeek(ts: number): string {
  const d = new Date(ts)
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}
