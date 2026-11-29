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
  ClaudeAccess,
  ClaudeActivity,
  CalculationKind,
  Database,
  DatabaseQuery,
  DatabaseRow,
  DatabaseSummary,
  DatabaseViewDef,
  PropertyDef,
  PropertyType,
  PropertyValue,
  SelectOption,
  ImportedDoc,
  HistoryEntry,
  HistoryVersion,
  EventType,
  Page,
  PageSummary,
  PageUpdate,
  SearchResult,
  Settings,
  TrashItem,
  UsageStats
} from '@shared/types'
import { isImageIcon } from '@shared/icon'
import { openDatabase, transaction } from './db'
import { PageStore } from './pages'
import { EventLog } from './events'
import { Backups } from './backups'
import { loadSettings, saveSettings } from './settings'
import { FileStore, type StoredFile } from './files'
import { History } from './history'
import { DatabaseStore } from './databases'
import { usageStats } from './stats'
import { breathe, prepareImport, prepareImportAsync, type SourceFile } from './importer'
import { effectiveAccess, type AccessInfo } from './claude/access'

export interface WorkspaceOptions {
  /** Replaceable clock, for tests. */
  now?: () => number
}

const DAY_MS = 24 * 60 * 60 * 1000
/** A stored file's name as it appears in pages: 64 hex characters and an extension. */
const STORED_FILE = /[a-f0-9]{64}\.[a-z0-9]{1,8}/g

export class Workspace {
  readonly db: DatabaseSync
  readonly pages: PageStore
  readonly events: EventLog
  readonly backups: Backups
  readonly files: FileStore
  readonly history: History
  readonly databases: DatabaseStore
  settings: Settings
  /** Last time a 'page_edit' event was logged per page, so typing doesn't flood the log. */
  private lastEditLog = new Map<string, number>()

  private constructor(
    readonly dataDir: string,
    private now: () => number
  ) {
    mkdirSync(join(dataDir, 'files'), { recursive: true })
    this.settings = loadSettings(join(dataDir, 'settings.json'))
    this.db = openDatabase(join(dataDir, 'workspace.db'))
    this.pages = new PageStore(this.db, now)
    this.files = new FileStore(join(dataDir, 'files'))
    this.databases = new DatabaseStore(this.db, this.pages, now)
    this.history = new History(this.db, now, (id) => {
      const p = this.pages.get(id)
      return p ? { title: p.title, icon: p.icon, content: p.content, props: p.databaseId ? JSON.stringify(p.props) : null } : null
    })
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
    this.history.flushAll()
    this.db.close()
  }

  /** Clean-up that runs at start-up and every few hours. */
  async maintenance(): Promise<{ purged: string[]; compacted: number; backups: BackupInfo[] }> {
    // Same path as "Delete forever": the sub-pages' history goes too.
    const purged = this.pages.expiredTrash(this.settings.trash.days)
    if (purged.length) this.events.log('page_delete', null, { count: this.deleteTrashed(purged), expired: purged.length })
    this.history.purge(this.settings.history.days)
    const compacted = this.events.compact(this.settings.stats.rawEventDays)
    await this.removeUnusedFilesAsync()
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
    if (before && (update.title !== undefined || update.icon !== undefined)) this.history.beforeChange(id, actor)
    const page = this.pages.update(id, update)
    if (update.title !== undefined && before && before.title !== page.title) {
      this.events.log('page_rename', id, null, actor)
    }
    if (update.icon !== undefined && before && before.icon !== page.icon) {
      this.events.log('page_icon', id, { picture: isImageIcon(page.icon) }, actor)
    }
    if (update.cover !== undefined && before && before.cover !== page.cover) {
      this.events.log('page_cover', id, { removed: page.cover === null }, actor)
    }
    return page
  }

  /** Saves the page body (editor blocks as JSON). */
  savePageContent(id: string, json: string, actor: Actor = 'user'): void {
    try {
      JSON.parse(json)
    } catch {
      throw new Error('Page content must be valid JSON.')
    }
    this.history.beforeChange(id, actor)
    this.pages.setContent(id, json)
    const t = this.now()
    const last = this.lastEditLog.get(id) ?? 0
    if (t - last > 60_000) {
      this.events.log('page_edit', id, null, actor)
      this.lastEditLog.set(id, t)
    }
  }

  /** Copies a file into the app's own storage and returns its address. */
  storeFile(name: string, data: Uint8Array, pageId: string | null = null, actor: Actor = 'user'): StoredFile {
    const file = this.files.store(name, data)
    this.events.log('file_upload', pageId, { kind: file.kind, bytes: file.bytes }, actor)
    return file
  }

  /** The same, pausing now and then so the app keeps answering (big imports). */
  async prepareImportAsync(
    files: SourceFile[],
    extra?: (path: string) => Uint8Array | null,
    onProgress?: (done: number, total: number) => void
  ): Promise<ImportedDoc[]> {
    const docs = await prepareImportAsync(files, (name, data) => this.storeFile(name, data), extra, onProgress)
    this.events.log('page_import', null, { files: files.length, pages: docs.length })
    return docs
  }

  /** Reads files to import (images inside them are stored straight away). */
  prepareImport(files: SourceFile[], extra?: (path: string) => Uint8Array | null): ImportedDoc[] {
    const docs = prepareImport(files, (name, data) => this.storeFile(name, data), extra)
    this.events.log('page_import', null, { files: files.length, pages: docs.length })
    return docs
  }

  search(query: string): SearchResult[] {
    const results = this.pages.search(query)
    this.events.log('search', null, { length: query.length, results: results.length })
    return results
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
    const count = this.deleteTrashed([id])
    this.events.log('page_delete', id, { count })
  }

  /**
   * Deletes the given trashed pages (each with the sub-pages trashed with it)
   * and their history, in one step written to disk once: emptying a trash of
   * thousands of pages takes a moment, not one disk write per page.
   */
  private deleteTrashed(roots: string[]): number {
    if (roots.length === 0) return 0
    return transaction(this.db, () => {
      let count = 0
      const ids = this.db.prepare('SELECT id FROM pages WHERE trash_root = ?')
      for (const root of roots) {
        const row = this.db.prepare('SELECT trash_root FROM pages WHERE id = ?').get(root) as { trash_root: string | null } | undefined
        if (!row) continue
        if (row.trash_root !== root) throw new Error('Only pages in the trash can be deleted.')
        for (const r of ids.all(root) as { id: string }[]) this.history.deletePage(r.id)
        count += Number(this.db.prepare('DELETE FROM pages WHERE trash_root = ?').run(root).changes)
      }
      // A database whose page is gone (deleted with it) has nothing left to show.
      this.db.prepare('DELETE FROM databases WHERE page_id NOT IN (SELECT id FROM pages)').run()
      return count
    })
  }

  /**
   * Deletes everything in the trash for good. Returns how many pages went.
   * Their pictures (ones no other page uses) are removed just after, in the
   * background, by `removeUnusedFilesAsync`.
   */
  emptyTrash(): number {
    const roots = (this.db.prepare('SELECT id FROM pages WHERE trash_root = id').all() as { id: string }[]).map((r) => r.id)
    const count = this.deleteTrashed(roots)
    this.events.log('trash_empty', null, { pages: count })
    return count
  }

  /**
   * Deletes stored files (pictures, audio) that no page, page history or
   * trashed page uses any more. Files younger than `graceMs` stay: an upload
   * or an import stores its files a moment before the page that uses them is
   * saved. Backups keep their own links to the files, so they stay complete.
   * Returns how many files were removed.
   */
  removeUnusedFiles(graceMs = 2 * DAY_MS): number {
    const steps = this.unusedFileSteps(graceMs)
    for (;;) {
      const r = steps.next()
      if (r.done) return r.value
    }
  }

  /** The same, pausing now and then so the app keeps answering (big workspaces). */
  async removeUnusedFilesAsync(graceMs = 2 * DAY_MS): Promise<number> {
    const steps = this.unusedFileSteps(graceMs)
    for (;;) {
      const r = steps.next()
      if (r.done) return r.value
      await breathe()
    }
  }

  private *unusedFileSteps(graceMs: number): Generator<void, number> {
    const used = new Set<string>()
    const sources = ['SELECT content, icon, cover, props FROM pages', 'SELECT content, icon, props FROM page_history', 'SELECT properties, views FROM databases']
    for (const sql of sources) {
      // Read in one go (a statement can't stay open across pauses), then scan.
      const rows = this.db.prepare(sql).all() as Record<string, string | null>[]
      for (let i = 0; i < rows.length; i++) {
        for (const value of Object.values(rows[i])) if (value) for (const m of value.matchAll(STORED_FILE)) used.add(m[0])
        if (i % 200 === 199) yield
      }
    }
    // File dates are real time (not the workspace clock tests can move).
    const removed = this.files.removeUnused(used, Date.now() - graceMs)
    if (removed > 0) this.events.log('files_cleanup', null, { removed })
    return removed
  }


  // ---- databases -----------------------------------------------------------

  createDatabase(parentId: string | null, inline: boolean, title = ''): Database {
    const d = this.databases.create(parentId, inline, title)
    this.events.log('database_create', d.pageId, { inline })
    return d
  }

  listDatabases(): DatabaseSummary[] {
    return this.databases.list()
  }

  databaseForPage(pageId: string): Database | null {
    return this.databases.forPage(pageId)
  }

  queryDatabase(databaseId: string, viewId: string | null = null): DatabaseQuery {
    return this.databases.query(databaseId, viewId)
  }

  updateDatabase(databaseId: string, patch: { title?: string; views?: DatabaseViewDef[]; defaultTemplateId?: string | null }): Database {
    const d = this.databases.update(databaseId, patch)
    this.events.log('database_edit', d.pageId, { what: Object.keys(patch) })
    return d
  }

  /** "Turn into page" (inline = false) or "Turn into inline" (true). */
  setDatabaseInline(databaseId: string, inline: boolean): Database {
    const host = this.databases.get(databaseId)
    const affected = inline ? this.pages.get(host.pageId)?.parentId ?? null : host.pageId
    if (affected) this.history.beforeChange(affected, 'user')
    const d = this.databases.setInline(databaseId, inline)
    this.events.log('database_edit', d.pageId, { what: inline ? 'turnIntoInline' : 'turnIntoPage' })
    return d
  }

  addProperty(
    databaseId: string,
    type: PropertyType,
    name: string,
    extra: { relationDatabaseId?: string; twoWay?: boolean; calculation?: CalculationKind } = {}
  ): PropertyDef {
    const p = this.databases.addProperty(databaseId, type, name, extra)
    this.events.log('database_edit', null, { databaseId, what: 'addProperty', type })
    return p
  }

  updateProperty(databaseId: string, propertyId: string, patch: Parameters<DatabaseStore['updateProperty']>[2]): PropertyDef {
    return this.databases.updateProperty(databaseId, propertyId, patch)
  }

  deleteProperty(databaseId: string, propertyId: string): void {
    this.databases.deleteProperty(databaseId, propertyId)
    this.events.log('database_edit', null, { databaseId, what: 'deleteProperty' })
  }

  addOption(databaseId: string, propertyId: string, name: string): SelectOption {
    return this.databases.addOption(databaseId, propertyId, name)
  }

  createRow(
    databaseId: string,
    init: { title?: string; props?: Record<string, PropertyValue>; templateId?: string | null } = {},
    actor: Actor = 'user'
  ): Page {
    const page = this.databases.createRow(databaseId, init)
    this.events.log('row_create', page.id, { databaseId, template: init.templateId ?? null }, actor)
    return page
  }

  getRow(pageId: string): { database: Database; row: DatabaseRow } | null {
    const page = this.pages.get(pageId)
    if (!page?.databaseId) return null
    const d = this.databases.find(page.databaseId)
    return d ? { database: d, row: this.databases.toRow(d, page) } : null
  }

  createTemplate(databaseId: string): Page {
    return this.databases.createRow(databaseId, { title: 'New template', isTemplate: true, templateId: null })
  }

  setRowProp(rowId: string, propertyId: string, value: PropertyValue, actor: Actor = 'user'): Page {
    this.history.beforeChange(rowId, actor)
    const page = this.databases.setRowProp(rowId, propertyId, value)
    this.events.log('row_edit', rowId, { propertyId }, actor)
    return page
  }

  // ---- history -----------------------------------------------------------

  listHistory(pageId: string): HistoryEntry[] {
    return this.history.list(pageId)
  }

  getHistoryVersion(entryId: number): HistoryVersion | null {
    const v = this.history.get(entryId)
    if (v) this.events.log('history_view', v.pageId)
    return v
  }

  /** The user left a page: whatever they typed becomes a history entry now. */
  endEditingSession(pageId: string): void {
    this.history.endSession(pageId)
  }

  /** Puts a page back the way it was in a history entry. The restore is a new entry. */
  restoreHistory(entryId: number): Page {
    const v = this.history.get(entryId)
    if (!v) throw new Error('That version no longer exists.')
    this.history.endSession(v.pageId)
    this.pages.update(v.pageId, { title: v.title, icon: v.icon })
    this.pages.setContent(v.pageId, v.content ?? '[]')
    if (v.props !== null) this.pages.setProps(v.pageId, JSON.parse(v.props) as Record<string, PropertyValue>)
    this.history.snapshot(v.pageId, 'user', 'restore')
    this.events.log('history_restore', v.pageId, { entryId })
    return this.pages.get(v.pageId)!
  }

  /**
   * Runs a change made by Claude (phase 5): the page is recorded before and
   * after, so the change can be undone in one step.
   */
  claudeChange<T>(pageId: string, change: () => T): T {
    this.history.endSession(pageId)
    if (this.history.list(pageId).length === 0) this.history.snapshot(pageId, 'user', 'baseline')
    const result = change()
    this.history.snapshot(pageId, 'claude', 'claude')
    return result
  }

  // ---- Claude ------------------------------------------------------------

  /** Sets what Claude may do with a page ('inherit' = same as the page above). */
  setClaudeAccess(id: string, access: ClaudeAccess): Page {
    this.pages.setClaudeAccess(id, access)
    this.events.log('claude_access', id, { access })
    return this.pages.get(id)!
  }

  /** What Claude may actually do with a page, after inheritance. */
  claudeAccessOf(id: string | null): AccessInfo {
    return effectiveAccess(this.pages, id, this.settings.claude.defaultAccess)
  }

  setClaudeSettings(patch: Partial<Settings['claude']>): Settings {
    const next = { ...this.settings.claude }
    if (patch.enabled !== undefined) next.enabled = !!patch.enabled
    if (patch.defaultAccess !== undefined) {
      if (patch.defaultAccess !== 'read' && patch.defaultAccess !== 'write') throw new Error(`Unknown access: ${patch.defaultAccess}`)
      next.defaultAccess = patch.defaultAccess
    }
    this.settings = { ...this.settings, claude: next }
    saveSettings(join(this.dataDir, 'settings.json'), this.settings)
    this.events.log('claude_settings', null, { ...next })
    return this.settings
  }

  /**
   * Records one thing Claude did. Kept even while statistics recording is
   * paused: this is the record of Claude's actions, not a usage statistic.
   */
  logClaude(tool: string, pageId: string | null, ok: boolean, summary: string): void {
    this.db
      .prepare('INSERT INTO events (ts, type, page_id, actor, data) VALUES (?, ?, ?, ?, ?)')
      .run(this.now(), 'claude_tool', pageId, 'claude', JSON.stringify({ tool, ok, summary: summary.slice(0, 300) }))
  }

  /** The most recent things Claude did, newest first. */
  claudeActivity(limit = 100): ClaudeActivity[] {
    const rows = this.db
      .prepare("SELECT ts, page_id, data FROM events WHERE type = 'claude_tool' ORDER BY id DESC LIMIT ?")
      .all(limit) as { ts: number; page_id: string | null; data: string | null }[]
    return rows.map((r) => {
      const d = (r.data ? JSON.parse(r.data) : {}) as { tool?: string; ok?: boolean; summary?: string }
      const page = r.page_id ? this.pages.get(r.page_id) : null
      return {
        ts: r.ts,
        tool: d.tool ?? '?',
        pageId: r.page_id,
        pageTitle: page ? page.title || 'Untitled' : null,
        ok: d.ok !== false,
        summary: d.summary ?? ''
      }
    })
  }

  // ---- settings ----------------------------------------------------------

  /** Browser access on or off (the main process starts or stops the web server). */
  setBrowserEnabled(enabled: boolean): Settings {
    this.settings = { ...this.settings, browser: { enabled: !!enabled } }
    saveSettings(join(this.dataDir, 'settings.json'), this.settings)
    this.events.log('browser_access', null, { enabled: !!enabled })
    return this.settings
  }

  setAppearance(patch: Partial<Appearance>): Settings {
    const next = { ...this.settings.appearance }
    if (patch.theme !== undefined) {
      if (!['system', 'light', 'dark'].includes(patch.theme)) throw new Error(`Unknown theme: ${patch.theme}`)
      next.theme = patch.theme
    }
    if (patch.font !== undefined) {
      if (!['roboto', 'lexend', 'serif', 'system'].includes(patch.font)) throw new Error(`Unknown font: ${patch.font}`)
      next.font = patch.font
    }
    if (patch.zoom !== undefined) {
      if (typeof patch.zoom !== 'number' || !(patch.zoom >= 0.5 && patch.zoom <= 3)) throw new Error(`Zoom must be between 50% and 300%.`)
      next.zoom = patch.zoom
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

  /** The usage dashboard's numbers for the last `periodDays` days (0 = everything). */
  usageStats(periodDays: number): UsageStats {
    const days = Number.isFinite(periodDays) ? Math.max(0, Math.min(3660, Math.round(periodDays))) : 30
    return usageStats(
      this.db,
      this.now(),
      days,
      (id) => {
        const p = this.pages.get(id)
        return p ? { title: p.title, icon: p.icon } : null
      },
      this.settings.stats.recording
    )
  }

  /** Turns recording of the usage log on or off. */
  setStatsRecording(on: boolean): Settings {
    // Logged while still on, so turning it off is itself recorded.
    if (!on) this.events.log('settings_change', null, { statsRecording: false })
    this.settings = { ...this.settings, stats: { ...this.settings.stats, recording: !!on } }
    saveSettings(join(this.dataDir, 'settings.json'), this.settings)
    this.events.enabled = !!on
    if (on) this.events.log('settings_change', null, { statsRecording: true })
    return this.settings
  }

  /** Deletes everything in the usage log. */
  clearStats(): void {
    this.events.clear()
  }
}
