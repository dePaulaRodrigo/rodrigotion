// The core: the one place every change goes through. The app window uses it
// today; Claude's connector will use it in phase 5. Because both go through
// here, permissions, history and the usage log can't be skipped.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Actor,
  Appearance,
  BackupInfo,
  EventType,
  Page,
  PageSummary,
  PageUpdate,
  Settings,
  TrashItem
} from '@shared/types'
import { openDatabase } from './db'
import { PageStore } from './pages'
import { EventLog } from './events'
import { Backups } from './backups'
import { loadSettings, saveSettings } from './settings'

export interface WorkspaceOptions {
  /** Replaceable clock, for tests. */
  now?: () => number
}

export class Workspace {
  readonly db: DatabaseSync
  readonly pages: PageStore
  readonly events: EventLog
  readonly backups: Backups
  settings: Settings

  private constructor(
    readonly dataDir: string,
    now: () => number
  ) {
    mkdirSync(join(dataDir, 'files'), { recursive: true })
    this.settings = loadSettings(join(dataDir, 'settings.json'))
    this.db = openDatabase(join(dataDir, 'workspace.db'))
    this.pages = new PageStore(this.db, now)
    this.events = new EventLog(this.db, now)
    this.events.enabled = this.settings.stats.recording
    this.backups = new Backups(
      this.db,
      dataDir,
      () => this.settings.backups.location ?? join(dataDir, 'backups'),
      () => ({ daily: this.settings.backups.dailyKeep, weekly: this.settings.backups.weeklyKeep }),
      now
    )
  }

  static open(dataDir: string, options: WorkspaceOptions = {}): Workspace {
    mkdirSync(dataDir, { recursive: true })
    return new Workspace(dataDir, options.now ?? Date.now)
  }

  close(): void {
    this.db.close()
  }

  /** Clean-up that runs at start-up and every few hours. */
  async maintenance(): Promise<{ purged: string[]; compacted: number; backups: BackupInfo[] }> {
    const purged = this.pages.purgeTrash(this.settings.trash.days)
    const compacted = this.events.compact(this.settings.stats.rawEventDays)
    const backups = await this.backups.runIfDue()
    for (const b of backups) this.events.log('backup', null, { kind: b.kind, name: b.name })
    return { purged, compacted, backups }
  }

  // ---- pages -------------------------------------------------------------

  listTree(): PageSummary[] {
    return this.pages.listTree()
  }

  getPage(id: string): Page | null {
    return this.pages.get(id)
  }

  createPage(parentId: string | null, title = '', actor: Actor = 'user'): Page {
    const page = this.pages.create(parentId, title)
    this.events.log('page_create', page.id, parentId ? { parentId } : null, actor)
    return page
  }

  updatePage(id: string, update: PageUpdate, actor: Actor = 'user'): Page {
    const before = this.pages.get(id)
    const page = this.pages.update(id, update)
    if (update.title !== undefined && before && before.title !== page.title) {
      this.events.log('page_rename', id, null, actor)
    }
    if (update.icon !== undefined && before && before.icon !== page.icon) {
      this.events.log('page_icon', id, null, actor)
    }
    return page
  }

  movePage(id: string, parentId: string | null, beforeId: string | null, actor: Actor = 'user'): void {
    this.pages.move(id, parentId, beforeId)
    this.events.log('page_move', id, { parentId }, actor)
  }

  setFavorite(id: string, favorite: boolean): void {
    this.pages.setFavorite(id, favorite)
    this.events.log('page_favorite', id, { favorite })
  }

  trashPage(id: string, actor: Actor = 'user'): void {
    const count = this.pages.trash(id)
    this.events.log('page_trash', id, { count }, actor)
  }

  listTrash(): TrashItem[] {
    return this.pages.listTrash(this.settings.trash.days)
  }

  restorePage(id: string): void {
    this.pages.restore(id)
    this.events.log('page_restore', id)
  }

  deleteForever(id: string): void {
    const count = this.pages.deleteForever(id)
    this.events.log('page_delete', id, { count })
  }

  // ---- settings ----------------------------------------------------------

  setAppearance(patch: Partial<Appearance>): Settings {
    const next = { ...this.settings.appearance }
    if (patch.theme !== undefined) {
      if (!['system', 'light', 'dark'].includes(patch.theme)) throw new Error(`Unknown theme: ${patch.theme}`)
      next.theme = patch.theme
    }
    if (patch.font !== undefined) {
      if (!['roboto', 'lexend', 'serif'].includes(patch.font)) throw new Error(`Unknown font: ${patch.font}`)
      next.font = patch.font
    }
    this.settings = { ...this.settings, appearance: next }
    saveSettings(join(this.dataDir, 'settings.json'), this.settings)
    this.events.log('settings_change', null, { appearance: next })
    return this.settings
  }

  // ---- usage log ---------------------------------------------------------

  logEvent(type: EventType, pageId: string | null = null, data: Record<string, unknown> | null = null): void {
    this.events.log(type, pageId, data)
  }
}
