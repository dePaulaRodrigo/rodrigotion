// The list of things the interface may ask the main process to do.
// The preload script and the main process both read this list, so a method
// that isn't here can't be called from the window at all.

import type {
  AppInfo,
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
  Appearance,
  BackupInfo,
  BrowserAccess,
  UsageStats,
  ClaudeAccess,
  ClaudeActivity,
  ClaudeStatus,
  EventType,
  HistoryEntry,
  HistoryVersion,
  ImportedDoc,
  Page,
  PageSummary,
  PageUpdate,
  SearchResult,
  Settings,
  TrashItem
} from './types'

export interface RodrigotionApi {
  appInfo(): Promise<AppInfo>
  listTree(): Promise<PageSummary[]>
  getPage(id: string): Promise<Page | null>
  createPage(parentId: string | null, title?: string): Promise<Page>
  updatePage(id: string, update: PageUpdate): Promise<Page>
  savePageContent(id: string, json: string): Promise<void>
  search(query: string): Promise<SearchResult[]>
  listHistory(pageId: string): Promise<HistoryEntry[]>
  getHistoryVersion(entryId: number): Promise<HistoryVersion | null>
  restoreHistory(entryId: number): Promise<Page>
  endEditingSession(pageId: string): Promise<void>
  /** Stores a file (image, audio, attachment) and returns the address to show it with. */
  uploadFile(name: string, data: Uint8Array, pageId: string | null): Promise<{ url: string; kind: string }>
  /** Move a page under `parentId` (null = top level), placed before `beforeId` (null = at the end). */
  movePage(id: string, parentId: string | null, beforeId: string | null): Promise<void>
  setFavorite(id: string, favorite: boolean): Promise<void>
  trashPage(id: string): Promise<void>
  listTrash(): Promise<TrashItem[]>
  restorePage(id: string): Promise<void>
  deleteForever(id: string): Promise<void>
  /** Deletes everything in the trash for good; returns how many pages. */
  emptyTrash(): Promise<number>
  logEvent(type: EventType, pageId?: string | null, data?: Record<string, unknown>): Promise<void>
  getSettings(): Promise<Settings>
  // databases
  listDatabases(): Promise<DatabaseSummary[]>
  databaseForPage(pageId: string): Promise<Database | null>
  queryDatabase(databaseId: string, viewId: string | null): Promise<DatabaseQuery>
  createDatabase(parentId: string | null, inline: boolean, title: string): Promise<Database>
  updateDatabase(databaseId: string, patch: { title?: string; views?: DatabaseViewDef[]; defaultTemplateId?: string | null }): Promise<Database>
  addProperty(
    databaseId: string,
    type: PropertyType,
    name: string,
    extra: { relationDatabaseId?: string; twoWay?: boolean; calculation?: CalculationKind }
  ): Promise<PropertyDef>
  updateProperty(
    databaseId: string,
    propertyId: string,
    patch: Partial<Pick<PropertyDef, 'name' | 'options' | 'calculation' | 'numberFormat'>> & { type?: PropertyType }
  ): Promise<PropertyDef>
  deleteProperty(databaseId: string, propertyId: string): Promise<void>
  addOption(databaseId: string, propertyId: string, name: string): Promise<SelectOption>
  createRow(databaseId: string, init: { title?: string; props?: Record<string, PropertyValue>; templateId?: string | null }): Promise<Page>
  createTemplate(databaseId: string): Promise<Page>
  setRowProp(rowId: string, propertyId: string, value: PropertyValue): Promise<Page>
  setAppearance(patch: Partial<Appearance>): Promise<Settings>
  listBackups(): Promise<BackupInfo[]>
  backupNow(): Promise<BackupInfo>
  /** Asks where to save, then writes the whole workspace as one .zip. Null if cancelled. */
  exportWorkspace(): Promise<{ path: string; pages: number; files: number; bytes: number } | null>
  /**
   * Asks for an export .zip and, after confirming, restores it: the app
   * restarts with it (what was there is kept in backups/before-restore).
   * False if cancelled.
   */
  restoreWorkspace(): Promise<boolean>
  openDataFolder(): Promise<void>
  /**
   * Prints the window (laid out by the print styles) to a PDF and asks where to
   * save it. Returns the saved path, or null if cancelled.
   */
  /** Asks which files to import and reads them. Empty if cancelled. */
  pickImportFiles(): Promise<ImportedDoc[]>
  exportPdf(pageId: string, variant: 'teacher' | 'student', folder?: string | null): Promise<string | null>
  /** Asks for a folder (for batch PDF export). Null if cancelled. */
  pickFolder(): Promise<string | null>
  /** A database row (or template) with its database, for the page's property list. */
  getRow(pageId: string): Promise<{ database: Database; row: DatabaseRow } | null>
  // Claude connector
  /** Sets what Claude may do with a page. */
  setClaudeAccess(pageId: string, access: ClaudeAccess): Promise<Page>
  /** What Claude may actually do with a page, after inheritance, and which page decided it. */
  claudeAccessOf(pageId: string): Promise<{ access: 'read' | 'write'; decidedBy: string | null }>
  claudeStatus(): Promise<ClaudeStatus>
  setClaudeSettings(patch: { enabled?: boolean; defaultAccess?: 'read' | 'write' }): Promise<ClaudeStatus>
  /** Adds Rubicon to Claude desktop's settings file. */
  installInClaude(): Promise<ClaudeStatus>
  claudeActivity(limit?: number): Promise<ClaudeActivity[]>
  /** Makes everything bigger or smaller, or back to 100%. Returns the new zoom (1 = 100%). */
  zoom(step: 'in' | 'out' | 'reset'): Promise<number>
  /** "Turn into page" (inline = false) or "Turn into inline" (true). */
  setDatabaseInline(databaseId: string, inline: boolean): Promise<Database>
  // Browser access (a tab on this computer, e.g. to share it in Google Meet)
  browserAccess(): Promise<BrowserAccess>
  setBrowserAccess(enabled: boolean): Promise<BrowserAccess>
  /** Turns browser access on if needed and opens the app in the default browser. */
  openInBrowser(): Promise<BrowserAccess>
  /** Reads files picked in a browser tab, like pickImportFiles does after its dialog. */
  importFiles(files: { name: string; data: Uint8Array }[]): Promise<ImportedDoc[]>
  /** Picks a folder (an unzipped Notion export) and reads everything in it, like pickImportFiles. */
  pickImportFolder(): Promise<ImportedDoc[]>
  // Usage dashboard (Settings → Usage)
  /** Totals, bars and most-used pages for the last `periodDays` days (0 = everything). */
  usageStats(periodDays: number): Promise<UsageStats>
  setStatsRecording(on: boolean): Promise<Settings>
  clearStats(): Promise<void>
}

/**
 * Requests from the main process to the window, and news of Claude's changes.
 * Exposed as window.rodrigotionHost.
 */
export interface RodrigotionHost {
  /** Handles one request; the answer goes back to the main process. */
  onRequest(handler: (kind: string, payload: unknown) => Promise<unknown>): void
  /** Claude changed these pages (tree: the page list changed too). */
  onClaudeChanged(listener: (change: { pageIds: string[]; tree: boolean }) => void): () => void
  /** The zoom changed (keyboard, mouse wheel or menu); 1 = 100%. */
  onZoom(listener: (zoom: number) => void): () => void
  /** How far the main process is in reading an import (before pages are made). */
  onImportProgress(listener: (p: { stage: 'unpacking' | 'reading'; done: number; total: number }) => void): () => void
}

export const API_METHODS = [
  'appInfo',
  'listTree',
  'getPage',
  'createPage',
  'updatePage',
  'savePageContent',
  'search',
  'listHistory',
  'getHistoryVersion',
  'restoreHistory',
  'endEditingSession',
  'uploadFile',
  'movePage',
  'setFavorite',
  'trashPage',
  'listTrash',
  'restorePage',
  'deleteForever',
  'emptyTrash',
  'logEvent',
  'getSettings',
  'listDatabases',
  'databaseForPage',
  'queryDatabase',
  'createDatabase',
  'updateDatabase',
  'addProperty',
  'updateProperty',
  'deleteProperty',
  'addOption',
  'createRow',
  'createTemplate',
  'setRowProp',
  'setAppearance',
  'listBackups',
  'backupNow',
  'exportWorkspace',
  'restoreWorkspace',
  'openDataFolder',
  'exportPdf',
  'pickFolder',
  'getRow',
  'pickImportFiles',
  'setClaudeAccess',
  'claudeAccessOf',
  'claudeStatus',
  'setClaudeSettings',
  'installInClaude',
  'claudeActivity',
  'zoom',
  'setDatabaseInline',
  'browserAccess',
  'setBrowserAccess',
  'openInBrowser',
  'importFiles',
  'pickImportFolder',
  'usageStats',
  'setStatsRecording',
  'clearStats'
] as const satisfies readonly (keyof RodrigotionApi)[]

export type ApiMethod = (typeof API_METHODS)[number]

/** Every interface method must be in the list above, and vice versa. */
type _Check = Exclude<keyof RodrigotionApi, ApiMethod> extends never ? true : never
export const _apiComplete: _Check = true
