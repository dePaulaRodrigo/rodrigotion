// Types shared by the core, the main process and the interface.

/** Who made a change. Recorded in events and, from phase 2, in page history. */
export type Actor = 'user' | 'claude'

/** Claude's access to a page. 'inherit' means: same as the parent page. */
export type ClaudeAccess = 'inherit' | 'read' | 'write'

/** The small version of a page used to draw the sidebar. */
export interface PageSummary {
  id: string
  parentId: string | null
  kind?: 'page' | 'database'
  title: string
  icon: string | null
  position: number
  favorite: boolean
}

/** A full page. `content` holds the editor blocks from phase 2 on. */
export interface Page extends PageSummary {
  /** A picture's address, shown above the title. */
  cover: string | null
  /** Which part of the cover shows: 0 its top … 100 its bottom. */
  coverY: number
  content: string | null
  /** 'database' for a full-page database (shown as the database, no body). */
  kind: 'page' | 'database'
  /** Set when the page is a row of a database. */
  databaseId: string | null
  /** Property values when it's a row. */
  props: Record<string, PropertyValue>
  /** A template page of a database (hidden from the sidebar and views). */
  isTemplate: boolean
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
  coverY?: number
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
  | 'page_cover'
  | 'page_move'
  | 'page_favorite'
  | 'page_trash'
  | 'page_restore'
  | 'page_delete'
  | 'quick_find'
  | 'backup'
  | 'workspace_export'
  | 'trash_empty'
  | 'files_cleanup'
  | 'history_nav'
  | 'workspace_restore'
  | 'settings_change'
  | 'database_create'
  | 'database_edit'
  | 'row_create'
  | 'row_edit'
  | 'claude_tool'
  | 'claude_access'
  | 'claude_settings'
  | 'zoom'
  | 'browser_access'
  | 'browser_open'
  | 'image_crop'

/** Usage totals over a period (see core/stats.ts). */
export interface UsageTotals {
  /** Time with a page open on screen. */
  timeOnPagesMs: number
  daysUsed: number
  pagesOpened: number
  /** Different pages written in. */
  pagesEdited: number
  pagesCreated: number
  presentations: number
  pdfExports: number
  imports: number
  searches: number
  picturesAdded: number
  /** Things Claude did through the connector. */
  claudeActions: number
}

export interface UsageStats {
  /** Days covered (0 = everything recorded). */
  periodDays: number
  from: number
  to: number
  totals: UsageTotals
  /** The same period just before, for comparison (null for "everything"). */
  previous: UsageTotals | null
  /** The bars: one per day (up to 3 months), week (a year) or month (everything). */
  unit: 'day' | 'week' | 'month'
  buckets: { start: number; label: string; ms: number; edits: number }[]
  /** Time on pages by hour of the day (0–23), from detailed events only. */
  byHour: number[]
  topPages: { id: string; title: string; icon: string | null; ms: number; opens: number; deleted: boolean }[]
  /** The first day anything was recorded, or null. */
  recordingSince: number | null
  recording: boolean
}

/** Browser access: on or off, and the address that lets a browser in. */
export interface BrowserAccess {
  enabled: boolean
  /** Opens the app in a browser (sets its pass); null while off. */
  url: string | null
  /** The plain address, for a bookmark once a browser has been let in. */
  address: string | null
}

export type ThemeChoice = 'system' | 'light' | 'dark'
/** roboto and lexend are sans-serif; serif is Source Serif 4, the closest free match to Claude's reading font; system is the computer's own font. */
export type FontChoice = 'roboto' | 'lexend' | 'serif' | 'system'

export interface Appearance {
  theme: ThemeChoice
  font: FontChoice
  /** How big everything is drawn: 1 = 100%. Ctrl +/−/0 and Ctrl + mouse wheel. */
  zoom: number
}

/** The zoom levels Ctrl + and Ctrl − step through (as in a browser). */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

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
  /** The Claude connector (phase 5). */
  claude: {
    /** When off, the app answers no requests from Claude at all. */
    enabled: boolean
    /** Access for pages that (with all the pages above them) are set to 'inherit'. */
    defaultAccess: 'read' | 'write'
  }
  /** Rubicon in a browser tab on this computer (to share one tab in Google Meet). */
  browser: { enabled: boolean }
  pdf: {
    pageSize: 'A4' | 'Letter'
    bodyPt: number
    /** Shown at the top of every PDF page, e.g. your name. Empty = only the lesson title. */
    headerText: string
  }
}

/** One thing Claude did through the connector, for the activity list. */
export interface ClaudeActivity {
  ts: number
  tool: string
  pageId: string | null
  pageTitle: string | null
  ok: boolean
  /** Short description, or the error when ok is false. */
  summary: string
}

/** What the settings screen shows about the connector. */
export interface ClaudeStatus {
  enabled: boolean
  defaultAccess: 'read' | 'write'
  /** The connector is listening for Claude. */
  running: boolean
  /** The entry to put in Claude desktop's config file. */
  config: { command: string; args: string[]; env: Record<string, string> }
  /** Where Claude desktop keeps its config on this computer. */
  claudeConfigPath: string
  /** Rubicon is already listed in that file. */
  installed: boolean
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

// ---- databases (phase 3) ----------------------------------------------------

export type PropertyType =
  | 'title'
  | 'text'
  | 'number'
  | 'url'
  | 'select'
  | 'multiSelect'
  | 'status'
  | 'date'
  | 'checkbox'
  | 'relation'
  | 'createdTime'
  | 'editedTime'
  | 'calculation'

export type OptionColor = 'default' | 'gray' | 'brown' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'red'

export interface SelectOption {
  id: string
  name: string
  color: OptionColor
}

/** The built-in calculations that replace Notion's formula language. */
export type CalculationKind = 'checkedShare' | 'checkedCount' | 'relationCount'

export interface PropertyDef {
  id: string
  name: string
  type: PropertyType
  /** select, multiSelect, status */
  options?: SelectOption[]
  /** relation: the database whose rows it links to, and the matching property there (two-way). */
  relation?: { databaseId: string; pairedPropertyId: string | null }
  /** calculation */
  calculation?: { kind: CalculationKind; propertyIds?: string[] }
  /** number */
  numberFormat?: 'plain' | 'percent'
}

export type FilterOp = 'is' | 'isNot' | 'contains' | 'notContains' | 'isEmpty' | 'isNotEmpty' | 'gt' | 'lt'

export interface ViewFilter {
  propertyId: string
  op: FilterOp
  value?: string | number | boolean | null
}

export interface ViewSort {
  propertyId: string
  direction: 'asc' | 'desc'
}

export interface DatabaseViewDef {
  id: string
  name: string
  type: 'table' | 'gallery'
  filters: ViewFilter[]
  sorts: ViewSort[]
  /** Property ids in display order; ones not listed are hidden. */
  visible: string[]
  widths: Record<string, number>
  /** gallery: show the first image of each page as a card cover */
  cardPreview?: boolean
}

export interface Database {
  id: string
  /** For a full-page database: its own page. For an inline one: the page it sits in. */
  pageId: string
  inline: boolean
  title: string
  properties: PropertyDef[]
  views: DatabaseViewDef[]
  defaultTemplateId: string | null
  createdAt: number
  updatedAt: number
}

/** A property value as stored: depends on the property type. */
export type PropertyValue = string | number | boolean | string[] | null

export interface DatabaseRow {
  id: string
  title: string
  icon: string | null
  props: Record<string, PropertyValue>
  /** Calculated values and created/edited times, ready to show. */
  computed: Record<string, PropertyValue>
  createdAt: number
  updatedAt: number
  /** The page's cover, else its first image, for gallery cards. */
  cover: string | null
  /** Which part of the page's own cover shows (0 top … 100 bottom); 50 for a first image. */
  coverY: number
}

export interface DatabaseQuery {
  database: Database
  view: DatabaseViewDef
  rows: DatabaseRow[]
  templates: { id: string; title: string; icon: string | null }[]
}

export interface DatabaseSummary {
  id: string
  title: string
  pageId: string
  inline: boolean
}
