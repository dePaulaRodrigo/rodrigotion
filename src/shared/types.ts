// Types shared by the core, the main process and the interface.

/** Who made a change. Recorded in events and, from phase 2, in page history. */
export type Actor = 'user' | 'claude'

/** Claude's access to a page. 'inherit' means: same as the parent page. */
export type ClaudeAccess = 'inherit' | 'read' | 'write'

/** The small version of a page used to draw the sidebar. */
export interface PageSummary {
  id: string
  parentId: string | null
  title: string
  icon: string | null
  position: number
  favorite: boolean
}

/** A full page. `content` holds the editor blocks from phase 2 on. */
export interface Page extends PageSummary {
  cover: string | null
  content: string | null
  claudeAccess: ClaudeAccess
  createdAt: number
  updatedAt: number
  trashedAt: number | null
}

/** A page sitting in the trash (only the page that was trashed, not its sub-pages). */
export interface TrashItem {
  id: string
  title: string
  icon: string | null
  trashedAt: number
  /** How many sub-pages went to the trash with it. */
  descendantCount: number
  /** Days left before the automatic clean-up deletes it. */
  daysLeft: number
}

export interface SearchResult {
  id: string
  parentId: string | null
  title: string
  icon: string | null
  /** Text around the match, when the match is in the page's text. */
  snippet: string | null
  inTitle: boolean
}

/** Why a history entry was made. */
export type HistoryReason = 'baseline' | 'edit' | 'restore' | 'claude'

export interface HistoryEntry {
  id: number
  pageId: string
  ts: number
  actor: Actor
  reason: HistoryReason
  title: string
  icon: string | null
}

export interface HistoryVersion extends HistoryEntry {
  content: string | null
  /** The entry before this one, to show what changed. */
  previousContent: string | null
}

/** A document read from an imported file, ready to become a page. */
export interface ImportedDoc {
  /** Path without extension; sub-pages name their parent with parentKey. */
  key: string
  parentKey: string | null
  title: string
  kind: 'markdown' | 'html' | 'csv' | 'pdf'
  /** Text of markdown, HTML and CSV files (images already stored and relinked). */
  text?: string
  /** Bytes of a PDF (its text is read in the window). */
  data?: Uint8Array
}

export interface PageUpdate {
  title?: string
  icon?: string | null
  cover?: string | null
}

/** Event types recorded for usage statistics. New ones can be added freely. */
export type EventType =
  | 'app_open'
  | 'app_close'
  | 'page_open'
  | 'page_time'
  | 'page_create'
  | 'page_edit'
  | 'search'
  | 'file_upload'
  | 'history_view'
  | 'pdf_export'
  | 'page_import'
  | 'presentation'
  | 'history_restore'
  | 'page_rename'
  | 'page_icon'
  | 'page_move'
  | 'page_favorite'
  | 'page_trash'
  | 'page_restore'
  | 'page_delete'
  | 'quick_find'
  | 'backup'
  | 'settings_change'

export type ThemeChoice = 'system' | 'light' | 'dark'
/** roboto and lexend are sans-serif; serif is Source Serif 4, the closest free match to Claude's reading font; system is the computer's own font. */
export type FontChoice = 'roboto' | 'lexend' | 'serif' | 'system'

export interface Appearance {
  theme: ThemeChoice
  font: FontChoice
}

export interface Settings {
  appearance: Appearance
  /** Where the formatting toolbar opens (used from phase 2). */
  toolbar: { openOn: 'rightclick' | 'shortcut' | 'selection' }
  history: { days: number }
  trash: { days: number }
  backups: {
    /** Folder for backups. null = the "backups" folder inside the data folder. */
    location: string | null
    dailyKeep: number
    weeklyKeep: number
  }
  stats: { recording: boolean; rawEventDays: number }
  pdf: {
    pageSize: 'A4' | 'Letter'
    bodyPt: number
    /** Shown at the top of every PDF page, e.g. your name. Empty = only the lesson title. */
    headerText: string
  }
}

export interface BackupInfo {
  kind: 'daily' | 'weekly'
  name: string
  path: string
  createdAt: number
}

export interface AppInfo {
  version: string
  dataDir: string
  dev: boolean
}
