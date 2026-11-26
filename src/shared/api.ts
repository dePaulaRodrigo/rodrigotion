// The list of things the interface may ask the main process to do.
// The preload script and the main process both read this list, so a method
// that isn't here can't be called from the window at all.

import type {
  AppInfo,
  Appearance,
  BackupInfo,
  EventType,
  Page,
  PageSummary,
  PageUpdate,
  Settings,
  TrashItem
} from './types'

export interface RodrigotionApi {
  appInfo(): Promise<AppInfo>
  listTree(): Promise<PageSummary[]>
  getPage(id: string): Promise<Page | null>
  createPage(parentId: string | null, title?: string): Promise<Page>
  updatePage(id: string, update: PageUpdate): Promise<Page>
  /** Move a page under `parentId` (null = top level), placed before `beforeId` (null = at the end). */
  movePage(id: string, parentId: string | null, beforeId: string | null): Promise<void>
  setFavorite(id: string, favorite: boolean): Promise<void>
  trashPage(id: string): Promise<void>
  listTrash(): Promise<TrashItem[]>
  restorePage(id: string): Promise<void>
  deleteForever(id: string): Promise<void>
  logEvent(type: EventType, pageId?: string | null, data?: Record<string, unknown>): Promise<void>
  getSettings(): Promise<Settings>
  setAppearance(patch: Partial<Appearance>): Promise<Settings>
  listBackups(): Promise<BackupInfo[]>
  backupNow(): Promise<BackupInfo>
  openDataFolder(): Promise<void>
}

export const API_METHODS = [
  'appInfo',
  'listTree',
  'getPage',
  'createPage',
  'updatePage',
  'movePage',
  'setFavorite',
  'trashPage',
  'listTrash',
  'restorePage',
  'deleteForever',
  'logEvent',
  'getSettings',
  'setAppearance',
  'listBackups',
  'backupNow',
  'openDataFolder'
] as const satisfies readonly (keyof RodrigotionApi)[]

export type ApiMethod = (typeof API_METHODS)[number]

/** Every interface method must be in the list above, and vice versa. */
type _Check = Exclude<keyof RodrigotionApi, ApiMethod> extends never ? true : never
export const _apiComplete: _Check = true
