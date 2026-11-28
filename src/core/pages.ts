// Pages: create, rename, nest, reorder, favourite, trash, restore.

import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { ClaudeAccess, Page, PageSummary, PageUpdate, PropertyValue, SearchResult, TrashItem } from '@shared/types'
import { transaction } from './db'
import { extractText, fold } from './content'

const DAY = 24 * 60 * 60 * 1000
const MAX_TITLE = 2000

interface PageRow {
  id: string
  parent_id: string | null
  title: string
  icon: string | null
  cover: string | null
  cover_y: number | null
  content: string | null
  position: number
  favorite: number
  claude_access: string
  created_at: number
  updated_at: number
  trashed_at: number | null
  trash_root: string | null
  kind: string
  database_id: string | null
  props: string | null
  is_template: number
}

export interface CreateOptions {
  kind?: 'page' | 'database'
  databaseId?: string | null
  props?: Record<string, PropertyValue>
  isTemplate?: boolean
  icon?: string | null
  content?: string | null
}

function toPage(r: PageRow): Page {
  return {
    id: r.id,
    parentId: r.parent_id,
    title: r.title,
    icon: r.icon,
    cover: r.cover,
    coverY: r.cover_y ?? 50,
    content: r.content,
    position: r.position,
    favorite: r.favorite === 1,
    claudeAccess: r.claude_access as ClaudeAccess,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    trashedAt: r.trashed_at,
    kind: r.kind === 'database' ? 'database' : 'page',
    databaseId: r.database_id,
    props: r.props ? (JSON.parse(r.props) as Record<string, PropertyValue>) : {},
    isTemplate: r.is_template === 1
  }
}

export class PageStore {
  constructor(
    private db: DatabaseSync,
    private now: () => number
  ) {}

  /** Every page that isn't in the trash, ordered for the sidebar. */
  listTree(): PageSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, parent_id, title, icon, position, favorite, kind
         FROM pages WHERE trashed_at IS NULL AND database_id IS NULL ORDER BY position`
      )
      .all() as unknown as PageRow[]
    return rows.map((r) => ({
      id: r.id,
      parentId: r.parent_id,
      title: r.title,
      icon: r.icon,
      position: r.position,
      favorite: r.favorite === 1,
      kind: r.kind === 'database' ? 'database' : 'page'
    }))
  }

  get(id: string): Page | null {
    const row = this.db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as unknown as
      | PageRow
      | undefined
    return row ? toPage(row) : null
  }

  private require(id: string): Page {
    const page = this.get(id)
    if (!page) throw new Error(`Page not found: ${id}`)
    return page
  }

  private requireLive(id: string): Page {
    const page = this.require(id)
    if (page.trashedAt !== null) throw new Error('That page is in the trash.')
    return page
  }

  create(parentId: string | null, title = '', options: CreateOptions = {}): Page {
    if (parentId) this.requireLive(parentId)
    const id = randomUUID()
    const t = this.now()
    const databaseId = options.databaseId ?? null
    // Rows are ordered among their database's rows; pages among their siblings.
    const last = (
      databaseId
        ? this.db.prepare('SELECT MAX(position) AS p FROM pages WHERE database_id = ? AND trashed_at IS NULL').get(databaseId)
        : this.db
            .prepare('SELECT MAX(position) AS p FROM pages WHERE parent_id IS ? AND trashed_at IS NULL AND database_id IS NULL')
            .get(parentId)
    ) as { p: number | null }
    const position = (last.p ?? 0) + 1
    const content = options.content ?? null
    const text = extractText(content)
    this.db
      .prepare(
        `INSERT INTO pages (id, parent_id, title, icon, content, page_text, search_text, position, created_at, updated_at,
                            kind, database_id, props, is_template)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        parentId,
        cleanTitle(title),
        options.icon ?? null,
        content,
        text,
        fold(text),
        position,
        t,
        t,
        options.kind ?? 'page',
        databaseId,
        options.props ? JSON.stringify(options.props) : null,
        options.isTemplate ? 1 : 0
      )
    return this.require(id)
  }

  /** Replaces a row's property values (validated by the database store). */
  setProps(id: string, props: Record<string, PropertyValue>): void {
    this.requireLive(id)
    this.db.prepare('UPDATE pages SET props = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(props), this.now(), id)
  }

  update(id: string, update: PageUpdate): Page {
    this.requireLive(id)
    const sets: string[] = []
    const values: (string | number | null)[] = []
    if (update.title !== undefined) {
      sets.push('title = ?')
      values.push(cleanTitle(update.title))
    }
    if (update.icon !== undefined) {
      sets.push('icon = ?')
      values.push(update.icon)
    }
    if (update.cover !== undefined) {
      sets.push('cover = ?')
      values.push(update.cover)
    }
    if (update.coverY !== undefined) {
      const y = Number(update.coverY)
      sets.push('cover_y = ?')
      values.push(Number.isFinite(y) ? Math.min(100, Math.max(0, y)) : 50)
    }
    if (sets.length > 0) {
      this.db
        .prepare(`UPDATE pages SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...values, this.now(), id)
    }
    return this.require(id)
  }

  /** Saves the editor's blocks (JSON) and refreshes the page's searchable text. */
  setContent(id: string, json: string): Page {
    this.requireLive(id)
    const text = extractText(json)
    this.db
      .prepare('UPDATE pages SET content = ?, page_text = ?, search_text = ?, updated_at = ? WHERE id = ?')
      .run(json, text, fold(text), this.now(), id)
    return this.require(id)
  }

  /** Finds live pages whose title or text contains `query` (accents and case ignored). */
  search(query: string, limit = 30): SearchResult[] {
    const q = fold(query.trim())
    if (!q) return []
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`
    const rows = this.db
      .prepare(
        `SELECT id, parent_id, title, icon, page_text, search_text FROM pages
         WHERE trashed_at IS NULL AND is_template = 0 AND search_text LIKE ? ESCAPE '\\'`
      )
      .all(like) as { id: string; parent_id: string | null; title: string; icon: string | null; page_text: string; search_text: string }[]
    const byText = new Map(rows.map((r) => [r.id, r]))
    const results: SearchResult[] = []
    // Title matches first (titles are folded here; there are few enough pages).
    const all = this.db
      .prepare('SELECT id, parent_id AS parentId, title, icon FROM pages WHERE trashed_at IS NULL AND is_template = 0 ORDER BY position')
      .all() as { id: string; parentId: string | null; title: string; icon: string | null }[]
    for (const p of all) {
      if (fold(p.title).includes(q)) {
        results.push({ id: p.id, parentId: p.parentId, title: p.title, icon: p.icon, snippet: null, inTitle: true })
        byText.delete(p.id)
      }
    }
    for (const r of byText.values()) {
      results.push({
        id: r.id,
        parentId: r.parent_id,
        title: r.title,
        icon: r.icon,
        snippet: snippet(r.page_text, r.search_text, q),
        inTitle: false
      })
    }
    return results.slice(0, limit)
  }

  setFavorite(id: string, favorite: boolean): void {
    this.requireLive(id)
    this.db.prepare('UPDATE pages SET favorite = ? WHERE id = ?').run(favorite ? 1 : 0, id)
  }

  /** What Claude may do with this page (and, through 'inherit', the pages below it). */
  setClaudeAccess(id: string, access: ClaudeAccess): void {
    if (!['inherit', 'read', 'write'].includes(access)) throw new Error(`Unknown access: ${access}`)
    this.requireLive(id)
    this.db.prepare('UPDATE pages SET claude_access = ? WHERE id = ?').run(access, id)
  }

  /** IDs of every live page below `id`, at any depth. */
  descendants(id: string): string[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE d(id) AS (
           SELECT id FROM pages WHERE parent_id = ? AND trashed_at IS NULL
           UNION ALL
           SELECT p.id FROM pages p JOIN d ON p.parent_id = d.id WHERE p.trashed_at IS NULL
         ) SELECT id FROM d`
      )
      .all(id) as { id: string }[]
    return rows.map((r) => r.id)
  }

  /** The chain of pages from the top level down to `id`, inclusive. */
  ancestry(id: string): PageSummary[] {
    const chain: PageSummary[] = []
    let current = this.get(id)
    const seen = new Set<string>()
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      chain.unshift({
        id: current.id,
        parentId: current.parentId,
        title: current.title,
        icon: current.icon,
        position: current.position,
        favorite: current.favorite
      })
      current = current.parentId ? this.get(current.parentId) : null
    }
    return chain
  }

  move(id: string, parentId: string | null, beforeId: string | null): void {
    transaction(this.db, () => {
      this.requireLive(id)
      if (parentId) {
        this.requireLive(parentId)
        if (parentId === id || this.descendants(id).includes(parentId)) {
          throw new Error("A page can't be moved inside itself.")
        }
      }
      const siblings = (
        this.db
          .prepare(
            `SELECT id, position FROM pages
             WHERE parent_id IS ? AND trashed_at IS NULL AND id != ? ORDER BY position`
          )
          .all(parentId, id) as { id: string; position: number }[]
      ).map((r) => ({ id: r.id, position: r.position }))

      let index = beforeId ? siblings.findIndex((s) => s.id === beforeId) : -1
      if (index === -1) index = siblings.length

      const prev = index > 0 ? siblings[index - 1].position : null
      const next = index < siblings.length ? siblings[index].position : null
      let position: number
      if (prev === null && next === null) position = 1
      else if (prev === null) position = next! - 1
      else if (next === null) position = prev + 1
      else position = (prev + next) / 2

      // Fractions eventually run out of precision; renumber the siblings when that happens.
      const tooClose = prev !== null && next !== null && next - prev < 1e-9
      if (tooClose) {
        siblings.splice(index, 0, { id, position: 0 })
        const stmt = this.db.prepare('UPDATE pages SET position = ? WHERE id = ?')
        siblings.forEach((s, i) => stmt.run(i + 1, s.id))
        position = index + 1
      }
      this.db
        .prepare('UPDATE pages SET parent_id = ?, position = ?, updated_at = ? WHERE id = ?')
        .run(parentId, position, this.now(), id)
    })
  }

  /** Moves a page and all its sub-pages to the trash. Returns how many pages went. */
  trash(id: string): number {
    return transaction(this.db, () => {
      this.requireLive(id)
      const ids = [id, ...this.descendants(id)]
      const t = this.now()
      const stmt = this.db.prepare(
        'UPDATE pages SET trashed_at = ?, trash_root = ? WHERE id = ?'
      )
      for (const pid of ids) stmt.run(t, id, pid)
      return ids.length
    })
  }

  listTrash(trashDays: number): TrashItem[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.title, p.icon, p.trashed_at,
           (SELECT COUNT(*) FROM pages c WHERE c.trash_root = p.id AND c.id != p.id) AS n
         FROM pages p WHERE p.trash_root = p.id ORDER BY p.trashed_at DESC`
      )
      .all() as { id: string; title: string; icon: string | null; trashed_at: number; n: number }[]
    const t = this.now()
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      icon: r.icon,
      trashedAt: r.trashed_at,
      descendantCount: r.n,
      daysLeft: Math.max(0, Math.ceil((r.trashed_at + trashDays * DAY - t) / DAY))
    }))
  }

  /**
   * Brings a trashed page (and the sub-pages that went with it) back.
   * If its old parent is gone or in the trash, it comes back at the top level.
   */
  restore(id: string): void {
    transaction(this.db, () => {
      const page = this.require(id)
      if (page.trashedAt === null) return
      const root = this.db.prepare('SELECT trash_root FROM pages WHERE id = ?').get(id) as {
        trash_root: string | null
      }
      if (root.trash_root !== id) {
        throw new Error('Restore the page this one was trashed with.')
      }
      const parent = page.parentId ? this.get(page.parentId) : null
      if (page.parentId && (!parent || parent.trashedAt !== null)) {
        const last = this.db
          .prepare('SELECT MAX(position) AS p FROM pages WHERE parent_id IS NULL AND trashed_at IS NULL')
          .get() as { p: number | null }
        this.db
          .prepare('UPDATE pages SET parent_id = NULL, position = ? WHERE id = ?')
          .run((last.p ?? 0) + 1, id)
      }
      this.db
        .prepare('UPDATE pages SET trashed_at = NULL, trash_root = NULL, updated_at = ? WHERE trash_root = ?')
        .run(this.now(), id)
    })
  }

  /** Permanently deletes a trashed page and the sub-pages trashed with it. */
  deleteForever(id: string): number {
    return transaction(this.db, () => {
      const root = this.db.prepare('SELECT trash_root FROM pages WHERE id = ?').get(id) as
        | { trash_root: string | null }
        | undefined
      if (!root) return 0
      if (root.trash_root !== id) throw new Error('Only pages in the trash can be deleted.')
      return Number(this.db.prepare('DELETE FROM pages WHERE trash_root = ?').run(id).changes)
    })
  }

  /** Deletes trashed pages older than `trashDays`. Returns the IDs removed. */
  purgeTrash(trashDays: number): string[] {
    const cutoff = this.now() - trashDays * DAY
    const roots = this.db
      .prepare('SELECT id FROM pages WHERE trash_root = id AND trashed_at < ?')
      .all(cutoff) as { id: string }[]
    for (const r of roots) this.deleteForever(r.id)
    return roots.map((r) => r.id)
  }

  count(): { live: number; trashed: number } {
    const r = this.db
      .prepare(
        `SELECT SUM(trashed_at IS NULL) AS live, SUM(trashed_at IS NOT NULL) AS trashed FROM pages`
      )
      .get() as { live: number | null; trashed: number | null }
    return { live: r.live ?? 0, trashed: r.trashed ?? 0 }
  }
}

/** About 120 characters around the first match. Folding keeps character positions for most text. */
function snippet(text: string, folded: string, q: string): string {
  const at = folded.indexOf(q)
  if (at === -1 || folded.length !== text.length) return text.slice(0, 120)
  const start = Math.max(0, at - 50)
  const end = Math.min(text.length, at + q.length + 70)
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\n/g, ' ') + (end < text.length ? '…' : '')
}

function cleanTitle(title: string): string {
  // Titles are one line; newlines would come from pasting.
  return title.replace(/[\r\n]+/g, ' ').slice(0, MAX_TITLE)
}
