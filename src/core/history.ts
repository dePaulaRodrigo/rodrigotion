// The 30-day change history. Each entry is a full copy of a page's title, icon
// and blocks at one moment. Entries are only ever added, never edited; the
// automatic clean-up is the only thing that removes them.
//
// When entries are made:
//  - after an editing session: typing paused for a minute, or the page was left
//  - before and after every change Claude makes (so Claude's edits undo in one step)
//  - when a past version is restored (the restore is itself a new entry)
// Images and audio are referenced by address, never copied, so entries stay small.

import type { DatabaseSync } from 'node:sqlite'
import type { Actor, HistoryEntry, HistoryReason } from '@shared/types'

const DAY = 24 * 60 * 60 * 1000
export const IDLE_BEFORE_SNAPSHOT = 60_000

interface Row {
  id: number
  page_id: string
  ts: number
  actor: string
  reason: string
  title: string
  icon: string | null
  content: string | null
  props: string | null
}

export interface PageState {
  title: string
  icon: string | null
  content: string | null
  /** A database row's property values (JSON), so history covers them too. */
  props: string | null
}

export class History {
  /** Pages edited since their last entry: page id -> time of the latest edit. */
  private dirty = new Map<string, { last: number; actor: Actor }>()

  constructor(
    private db: DatabaseSync,
    private now: () => number,
    private read: (pageId: string) => PageState | null
  ) {
    // Table and its no-changes trigger are created by migration 3 in db.ts.
  }

  /**
   * Call before a page is changed. The first change after a quiet period keeps
   * a copy of the page as it was, if history has nothing for it yet.
   */
  beforeChange(pageId: string, actor: Actor): void {
    if (!this.dirty.has(pageId)) {
      const hasAny = this.db.prepare('SELECT 1 FROM page_history WHERE page_id = ? LIMIT 1').get(pageId)
      const state = this.read(pageId)
      if (!hasAny && state && (state.title !== '' || hasContent(state.content))) {
        this.insert(pageId, actor, 'baseline', state)
      }
    }
    this.dirty.set(pageId, { last: this.now(), actor })
  }

  /** Records the page as it is now, unless it's identical to the last entry. */
  snapshot(pageId: string, actor: Actor, reason: HistoryReason): number | null {
    this.dirty.delete(pageId)
    const state = this.read(pageId)
    if (!state) return null
    const last = this.db
      .prepare('SELECT title, icon, content, props FROM page_history WHERE page_id = ? ORDER BY id DESC LIMIT 1')
      .get(pageId) as PageState | undefined
    if (last && last.title === state.title && last.icon === state.icon && last.content === state.content && last.props === state.props) {
      return null
    }
    return this.insert(pageId, actor, reason, state)
  }

  /** Ends the editing session of one page (it was closed). */
  endSession(pageId: string): void {
    const d = this.dirty.get(pageId)
    if (d) this.snapshot(pageId, d.actor, 'edit')
  }

  /** Snapshots pages nobody has typed in for a minute. Returns how many. */
  snapshotIdle(): number {
    const t = this.now()
    let n = 0
    for (const [pageId, d] of [...this.dirty]) {
      if (t - d.last >= IDLE_BEFORE_SNAPSHOT) {
        if (this.snapshot(pageId, d.actor, 'edit') !== null) n++
      }
    }
    return n
  }

  /** Ends every open session (the app is closing). */
  flushAll(): void {
    for (const [pageId, d] of [...this.dirty]) this.snapshot(pageId, d.actor, 'edit')
  }

  list(pageId: string): HistoryEntry[] {
    const rows = this.db
      .prepare('SELECT id, page_id, ts, actor, reason, title, icon FROM page_history WHERE page_id = ? ORDER BY id DESC')
      .all(pageId) as unknown as Row[]
    return rows.map((r) => toEntry(r))
  }

  get(id: number): (HistoryEntry & { content: string | null; props: string | null; previousContent: string | null }) | null {
    const row = this.db.prepare('SELECT * FROM page_history WHERE id = ?').get(id) as unknown as Row | undefined
    if (!row) return null
    const prev = this.db
      .prepare('SELECT content FROM page_history WHERE page_id = ? AND id < ? ORDER BY id DESC LIMIT 1')
      .get(row.page_id, id) as { content: string | null } | undefined
    return { ...toEntry(row), content: row.content, props: row.props, previousContent: prev ? prev.content : null }
  }

  /** Removes entries older than `days`, always keeping each page's newest entry. */
  purge(days: number): number {
    const cutoff = this.now() - days * DAY
    const r = this.db
      .prepare(
        `DELETE FROM page_history WHERE ts < ? AND id NOT IN
           (SELECT MAX(id) FROM page_history GROUP BY page_id)`
      )
      .run(cutoff)
    return Number(r.changes)
  }

  /** A page deleted forever takes its history with it. */
  deletePage(pageId: string): void {
    this.dirty.delete(pageId)
    this.db.prepare('DELETE FROM page_history WHERE page_id = ?').run(pageId)
  }

  private insert(pageId: string, actor: Actor, reason: HistoryReason, s: PageState): number {
    const r = this.db
      .prepare(
        'INSERT INTO page_history (page_id, ts, actor, reason, title, icon, content, props) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(pageId, this.now(), actor, reason, s.title, s.icon, s.content, s.props)
    return Number(r.lastInsertRowid)
  }
}

function toEntry(r: Row): HistoryEntry {
  return {
    id: r.id,
    pageId: r.page_id,
    ts: r.ts,
    actor: r.actor as Actor,
    reason: r.reason as HistoryReason,
    title: r.title,
    icon: r.icon
  }
}

function hasContent(json: string | null): boolean {
  if (!json) return false
  try {
    const blocks = JSON.parse(json) as { content?: unknown[]; type?: string }[]
    return blocks.some((b) => b.type !== 'paragraph' || (Array.isArray(b.content) && b.content.length > 0))
  } catch {
    return false
  }
}
