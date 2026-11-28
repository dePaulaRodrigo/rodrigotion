// The Claude connector's tools. Every tool goes through the Workspace, so the
// rules hold no matter what Claude asks:
//  - a page Claude can only read can't be changed by any tool;
//  - every change is recorded in the page's history before and after, so it
//    can be undone in one step (page ⋯ → Page history);
//  - every call, allowed or refused, goes in Claude's activity list.
// The window does two jobs for the connector (see ConnectorHost): turning
// Markdown into editor blocks, and saving/reloading a page that is open.

import { iconText } from '@shared/icon'
import { statsText } from '../stats'
import type { Database, Page, PageSummary, PropertyDef, PropertyValue } from '@shared/types'
import type { Workspace } from '../workspace'
import { fold } from '../content'
import { blocksToMarkdown, blocksToOutline, parseBlocks, type Block, type Names } from './markdown'
import { applyOps, prepareBlocks, type BlockOp } from './blockEdit'

export interface ConnectorHost {
  /** Markdown → editor blocks (done by the window's editor). */
  markdownToBlocks(markdown: string): Promise<Block[]>
  /** Saves anything still being typed on these pages, before Claude changes them. */
  beforeWrite(pageIds: string[]): Promise<void>
  /** Tells the window what changed, so it shows Claude's change at once. */
  afterWrite(change: { pageIds: string[]; tree: boolean }): void
}

export interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean }
}

export interface ToolResult {
  text: string
  isError?: boolean
}

const MAX_TEXT = 200_000

const str = (description: string): Record<string, unknown> => ({ type: 'string', description })

export const TOOLS: ToolDef[] = [
  {
    name: 'list_pages',
    title: 'List pages',
    description:
      'Lists pages as an indented tree with their ids. Without parent_id, starts at the top level. Database rows are not listed (use query_database). Pages marked [Claude can edit] or [read-only] have their own access setting; others inherit it from the page above.',
    inputSchema: {
      type: 'object',
      properties: {
        parent_id: str('Start below this page. Omit for the whole workspace.'),
        depth: { type: 'integer', minimum: 1, maximum: 10, description: 'How many levels to show (default 3).' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'search',
    title: 'Search',
    description: 'Finds pages (including database rows) by words in their title or text. Accents and case are ignored.',
    inputSchema: { type: 'object', properties: { query: str('Words to look for.') }, required: ['query'] },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'read_page',
    title: 'Read page',
    description:
      'Reads a page: title, where it is, whether Claude may edit it, its properties if it is a database row, its sub-pages, and its body. format "markdown" (default) is best for reading; "outline" lists every block with its id, for edit_blocks; "blocks" gives the exact editor JSON, including colours.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: str('The page id.'),
        format: { type: 'string', enum: ['markdown', 'outline', 'blocks'] }
      },
      required: ['page_id']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'list_databases',
    title: 'List databases',
    description: 'Lists every database with its id, the page it is on, and its columns.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'query_database',
    title: 'Query database',
    description:
      "Reads a database's rows with their values (option names, linked row titles). Uses the database's first view (its filters and sorts) unless another view is named.",
    inputSchema: {
      type: 'object',
      properties: {
        database_id: str('The database id, or the id of a full-page database\'s page.'),
        view: str('Name of a view to use (optional).'),
        limit: { type: 'integer', minimum: 1, maximum: 1000, description: 'Most rows to return (default 200).' }
      },
      required: ['database_id']
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'get_usage_stats',
    title: 'Usage statistics',
    description:
      "Rodrigo's own usage of Rodrigotion, from its local usage log: time on pages, days used, pages opened/edited/created, presentations, PDF exports, most-used pages and busiest hours.",
    inputSchema: {
      type: 'object',
      properties: { period_days: { type: 'integer', minimum: 0, maximum: 3660, description: 'How many days back (default 30); 0 = everything recorded.' } }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'create_page',
    title: 'Create page',
    description:
      'Creates a page inside parent_id (Claude must be allowed to edit the parent). The body is Markdown; <aside>💡 text</aside> makes a callout and <teacher>text</teacher> a teacher-only note.',
    inputSchema: {
      type: 'object',
      properties: {
        parent_id: str('Page to create it in. Omit for the top level (only if the default access is "edit").'),
        title: str('Page title.'),
        icon: str('An emoji (optional).'),
        markdown: str('Page body (optional).')
      },
      required: ['title']
    }
  },
  {
    name: 'write_page',
    title: 'Write page body',
    description:
      'Replaces a page\'s body with Markdown (mode "replace"), or adds Markdown at the end (mode "append"). Replacing loses colours and columns that Markdown can\'t express; for small changes to a formatted page use edit_blocks.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: str('The page id.'),
        markdown: str('The new body, or the part to add.'),
        mode: { type: 'string', enum: ['replace', 'append'], description: 'Default "append".' }
      },
      required: ['page_id', 'markdown']
    },
    annotations: { destructiveHint: true }
  },
  {
    name: 'edit_blocks',
    title: 'Edit blocks',
    description:
      'Precise changes by block id (get ids from read_page with format "outline"); everything else on the page stays exactly as it is. Operations run in order, and if one fails nothing is changed. Operations:\n' +
      '{"op":"insert","markdown":"…"} or {"op":"insert","blocks":[…]}, placed with "after":id, "before":id, "inside":id (as children) or "at":"start"|"end" (default end);\n' +
      '{"op":"replace","id":…,"markdown":"…" or "blocks":[…]};\n' +
      '{"op":"update","id":…,"type":…,"props":{…},"text":"plain text"} (props merge; colours are textColor/backgroundColor: gray, brown, orange, yellow, green, blue, purple, pink, red, default);\n' +
      '{"op":"delete","id":…};\n' +
      '{"op":"replace_text","find":"…","replace":"…","all":false} (keeps formatting; the text must sit inside one formatting run).\n' +
      'Blocks are BlockNote JSON, e.g. {"type":"paragraph","content":"text"}, {"type":"heading","props":{"level":2},"content":"Title"}, {"type":"callout","props":{"icon":"💡","backgroundColor":"yellow"},"content":"text"}, {"type":"teacherNote","content":"text"}.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: str('The page id.'),
        operations: { type: 'array', items: { type: 'object' }, minItems: 1 }
      },
      required: ['page_id', 'operations']
    },
    annotations: { destructiveHint: true }
  },
  {
    name: 'update_page',
    title: 'Rename page',
    description: "Changes a page's title and/or icon.",
    inputSchema: {
      type: 'object',
      properties: { page_id: str('The page id.'), title: str('New title.'), icon: str('New emoji, or "" to remove it.') },
      required: ['page_id']
    }
  },
  {
    name: 'create_row',
    title: 'Add database row',
    description:
      'Adds a row to a database. properties uses column names: text/URL as strings, numbers, true/false for checkboxes, dates as "YYYY-MM-DD", select/status as the option name, multi-select as a list of names, relations as a list of row titles or ids. A new select option is created if needed. template is a template name (omit for the database\'s default template, "" for none).',
    inputSchema: {
      type: 'object',
      properties: {
        database_id: str('The database id (or its page id).'),
        title: str('The row title.'),
        properties: { type: 'object', description: 'Column name → value.' },
        template: str('Template name (optional).'),
        markdown: str('Body for the row\'s page (optional; replaces the template body).')
      },
      required: ['database_id']
    }
  },
  {
    name: 'update_row',
    title: 'Update database row',
    description: "Changes a row's title and/or column values (same value forms as create_row; null empties a value).",
    inputSchema: {
      type: 'object',
      properties: { row_id: str('The row (page) id.'), title: str('New title.'), properties: { type: 'object', description: 'Column name → value.' } },
      required: ['row_id']
    }
  },
  {
    name: 'trash_page',
    title: 'Move page to trash',
    description: 'Moves a page (and the pages inside it) to the trash. Rodrigo can restore it for 30 days.',
    inputSchema: { type: 'object', properties: { page_id: str('The page id.') }, required: ['page_id'] },
    annotations: { destructiveHint: true }
  }
]

export const INSTRUCTIONS = `Rodrigotion is Rodrigo's personal notes app (a Notion replacement on his computer). He is an English teacher: it holds his lessons, student pages and databases.
Access rules are enforced by the app: each page is either read-only for Claude or editable, inherited from the page above. If a write is refused, tell Rodrigo which page and that he can allow it in that page's ⋯ menu → Claude access; don't look for a way around it.
Every change Claude makes is saved in the page's history and can be undone from page ⋯ → Page history.
Prefer edit_blocks for changes to existing formatted pages (lessons use colours, callouts, columns and teacher-only notes), and read with format "outline" first to get block ids. Use write_page for new or plain pages.`

class ToolError extends Error {}

export class ClaudeConnector {
  constructor(
    private ws: Workspace,
    private host: ConnectorHost
  ) {}

  /** Runs one tool and records it in Claude's activity list. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const pageId = typeof args.page_id === 'string' ? args.page_id : typeof args.row_id === 'string' ? args.row_id : null
    try {
      if (!this.ws.settings.claude.enabled) throw new ToolError('The Claude connector is turned off in Rodrigotion\'s settings.')
      const r = await this.run(name, args ?? {})
      this.ws.logClaude(name, r.pageId ?? pageId, true, r.summary)
      return { text: truncate(r.text) }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.ws.logClaude(name, pageId, false, message)
      return { text: message, isError: true }
    }
  }

  private async run(name: string, a: Record<string, unknown>): Promise<{ text: string; summary: string; pageId?: string | null }> {
    switch (name) {
      case 'list_pages':
        return this.listPages(optStr(a, 'parent_id'), typeof a.depth === 'number' ? a.depth : 3)
      case 'search':
        return this.search(reqStr(a, 'query'))
      case 'get_usage_stats': {
        const days = typeof a.period_days === 'number' ? a.period_days : 30
        return { text: statsText(this.ws.usageStats(days)), summary: 'read usage statistics' }
      }
      case 'read_page':
        return this.readPage(reqStr(a, 'page_id'), (optStr(a, 'format') ?? 'markdown') as 'markdown' | 'outline' | 'blocks')
      case 'list_databases':
        return this.listDatabases()
      case 'query_database':
        return this.queryDatabase(reqStr(a, 'database_id'), optStr(a, 'view'), typeof a.limit === 'number' ? a.limit : 200)
      case 'create_page':
        return this.createPage(optStr(a, 'parent_id'), reqStr(a, 'title'), optStr(a, 'icon'), optStr(a, 'markdown'))
      case 'write_page':
        return this.writePage(reqStr(a, 'page_id'), reqStr(a, 'markdown'), optStr(a, 'mode') === 'replace' ? 'replace' : 'append')
      case 'edit_blocks':
        return this.editBlocks(reqStr(a, 'page_id'), a.operations)
      case 'update_page':
        return this.updatePage(reqStr(a, 'page_id'), optStr(a, 'title'), optStr(a, 'icon'))
      case 'create_row':
        return this.createRow(reqStr(a, 'database_id'), a)
      case 'update_row':
        return this.updateRow(reqStr(a, 'row_id'), optStr(a, 'title'), a.properties)
      case 'trash_page':
        return this.trashPage(reqStr(a, 'page_id'))
      default:
        throw new ToolError(`Unknown tool: ${name}`)
    }
  }

  // ---- helpers ---------------------------------------------------------------

  private names: Names = {
    page: (id) => {
      const p = this.ws.getPage(id)
      return p && p.trashedAt === null ? p.title || 'Untitled' : null
    },
    database: (id) => {
      const d = this.ws.databases.find(id)
      return d ? this.ws.databases.displayTitle(d) || 'Untitled database' : null
    }
  }

  private page(id: string): Page {
    const p = this.ws.getPage(id)
    if (!p || p.trashedAt !== null) throw new ToolError(`No page with id ${id}${p ? ' (it is in the trash)' : ''}.`)
    return p
  }

  private path(id: string): string {
    return this.ws.pages
      .ancestry(id)
      .map((p) => p.title || 'Untitled')
      .join(' / ')
  }

  private label(p: Page): string {
    return `"${p.title || 'Untitled'}"`
  }

  /** Refuses unless Claude may edit the page. */
  private requireWrite(pageId: string | null): void {
    const info = this.ws.claudeAccessOf(pageId)
    if (info.access === 'write') return
    if (!pageId) throw new ToolError('Claude may not create pages at the top level. Rodrigo can choose a page Claude may edit (⋯ menu → Claude access), or change the default in Settings → Claude.')
    const p = this.ws.getPage(pageId)
    const by = info.decidedBy && info.decidedBy !== pageId ? this.ws.getPage(info.decidedBy) : null
    throw new ToolError(
      `${p ? this.label(p) : 'That page'} is read-only for Claude${by ? ` (set on ${this.label(by)}, above it)` : info.decidedBy ? '' : ' (the default)'}. Rodrigo can allow edits in the page's ⋯ menu → Claude access.`
    )
  }

  private accessText(pageId: string): string {
    const info = this.ws.claudeAccessOf(pageId)
    return info.access === 'write' ? 'Claude can edit' : 'read-only for Claude'
  }

  private async withChange<T>(pageIds: string[], tree: boolean, change: () => T): Promise<T> {
    await this.host.beforeWrite(pageIds)
    try {
      return change()
    } finally {
      this.host.afterWrite({ pageIds, tree })
    }
  }

  private async toBlocks(markdown: string): Promise<Block[]> {
    if (!markdown.trim()) return []
    return prepareBlocks(await this.host.markdownToBlocks(markdown))
  }

  private database(idOrPage: string): Database {
    const d = this.ws.databases.find(idOrPage) ?? this.ws.databaseForPage(idOrPage)
    if (!d) throw new ToolError(`No database with id ${idOrPage}. list_databases shows them.`)
    return d
  }

  // ---- reading ---------------------------------------------------------------

  private listPages(parentId: string | null, depth: number): { text: string; summary: string } {
    const all = this.ws.listTree()
    const kids = new Map<string | null, PageSummary[]>()
    for (const p of all) kids.set(p.parentId, [...(kids.get(p.parentId) ?? []), p])
    if (parentId) this.page(parentId)
    const lines: string[] = []
    const walk = (id: string | null, level: number): void => {
      for (const p of kids.get(id) ?? []) {
        const full = this.ws.getPage(p.id)
        const own = full?.claudeAccess === 'write' ? ' [Claude can edit]' : full?.claudeAccess === 'read' ? ' [read-only]' : ''
        const db = p.kind === 'database' ? ' [database]' : ''
        const more = (kids.get(p.id)?.length ?? 0) > 0 && level + 1 >= depth ? ` (${kids.get(p.id)!.length} inside)` : ''
        lines.push(`${'  '.repeat(level)}- ${p.icon ? iconText(p.icon) + ' ' : ''}${p.title || 'Untitled'}  id:${p.id}${db}${own}${more}`)
        if (level + 1 < depth) walk(p.id, level + 1)
      }
    }
    walk(parentId, 0)
    const def = this.ws.settings.claude.defaultAccess === 'write' ? 'editable' : 'read-only'
    const head = parentId ? `Inside ${this.path(parentId)} (${this.accessText(parentId)}):` : `Workspace (pages without their own setting are ${def} unless a page above says otherwise):`
    return { text: `${head}\n${lines.join('\n') || '(no pages)'}`, summary: `listed ${lines.length} pages` }
  }

  private search(query: string): { text: string; summary: string } {
    const results = this.ws.pages.search(query, 50)
    const lines = results.map((r) => {
      const p = this.ws.getPage(r.id)
      const row = p?.databaseId ? ` (row of ${this.names.database(p.databaseId)})` : ''
      return `- ${r.icon ? iconText(r.icon) + ' ' : ''}${r.title || 'Untitled'}  id:${r.id}${row}\n  in: ${this.path(r.id)}${r.snippet ? `\n  …${r.snippet}…` : ''}`
    })
    return { text: lines.length ? lines.join('\n') : `Nothing found for "${query}".`, summary: `searched "${query.slice(0, 40)}" (${results.length})` }
  }

  private readPage(id: string, format: 'markdown' | 'outline' | 'blocks'): { text: string; summary: string; pageId: string } {
    const p = this.page(id)
    const lines = [`# ${p.icon ? iconText(p.icon) + ' ' : ''}${p.title || 'Untitled'}`, `id: ${p.id}`, `path: ${this.path(p.id)}`, `access: ${this.accessText(p.id)}`]
    lines.push(`last edited: ${new Date(p.updatedAt).toISOString().slice(0, 16).replace('T', ' ')}`)
    if (p.isTemplate) lines.push('this is a database template')
    if (p.databaseId) {
      const row = this.ws.getRow(p.id)
      if (row) {
        lines.push(`row of database: ${this.names.database(row.database.id)} (id:${row.database.id})`, 'properties:')
        for (const prop of row.database.properties) {
          if (prop.type === 'title') continue
          const v = prop.id in row.row.computed ? row.row.computed[prop.id] : row.row.props[prop.id]
          lines.push(`  ${prop.name}: ${this.display(prop, v ?? null)}`)
        }
      }
    }
    const subs = this.ws.listTree().filter((s) => s.parentId === p.id)
    if (subs.length) {
      lines.push('pages inside:')
      for (const s of subs) lines.push(`  - ${s.icon ? iconText(s.icon) + ' ' : ''}${s.title || 'Untitled'}  id:${s.id}${s.kind === 'database' ? ' [database]' : ''}`)
    }
    if (p.kind === 'database') {
      const d = this.ws.databaseForPage(p.id)
      lines.push('', `This page is a database${d ? ` (id:${d.id})` : ''}: use query_database to read its rows.`)
      return { text: lines.join('\n'), summary: 'read database page', pageId: p.id }
    }
    const blocks = parseBlocks(p.content)
    lines.push('', '---', '')
    if (blocks.length === 0) lines.push('(empty page)')
    else if (format === 'blocks') lines.push(JSON.stringify(blocks, null, 1))
    else if (format === 'outline') lines.push(blocksToOutline(blocks, this.names))
    else lines.push(blocksToMarkdown(blocks, this.names))
    return { text: lines.join('\n'), summary: `read (${format})`, pageId: p.id }
  }

  private listDatabases(): { text: string; summary: string } {
    const list = this.ws.listDatabases()
    const lines = list.map((s) => {
      const d = this.ws.databases.get(s.id)
      const cols = d.properties.map((p) => `${p.name} (${p.type}${p.options?.length ? `: ${p.options.map((o) => o.name).join(', ')}` : ''})`).join('; ')
      const where = s.inline ? `inline on "${this.names.page(s.pageId) ?? '?'}" (page id:${s.pageId})` : `full page id:${s.pageId}`
      return `- ${s.title || 'Untitled database'}  id:${s.id}, ${where}, ${this.accessText(s.pageId)}\n  columns: ${cols}`
    })
    return { text: lines.join('\n') || '(no databases)', summary: `listed ${list.length} databases` }
  }

  private queryDatabase(idOrPage: string, viewName: string | null, limit: number): { text: string; summary: string; pageId: string } {
    const d = this.database(idOrPage)
    const view = viewName ? d.views.find((v) => fold(v.name) === fold(viewName)) : null
    if (viewName && !view) throw new ToolError(`No view named "${viewName}". Views: ${d.views.map((v) => v.name).join(', ')}.`)
    const q = this.ws.queryDatabase(d.id, view?.id ?? null)
    const rows = q.rows.slice(0, Math.max(1, Math.min(limit, 1000)))
    const out = {
      database: {
        id: d.id,
        title: q.database.title,
        pageId: d.pageId,
        access: this.accessText(d.pageId),
        view: q.view.name,
        views: d.views.map((v) => v.name),
        columns: d.properties.map((p) => ({ name: p.name, type: p.type, ...(p.options ? { options: p.options.map((o) => o.name) } : {}) })),
        templates: q.templates.map((t) => t.title || 'Untitled')
      },
      rowCount: q.rows.length,
      rows: rows.map((r) => {
        const values: Record<string, PropertyValue> = {}
        for (const prop of d.properties) {
          if (prop.type === 'title') continue
          const v = prop.id in r.computed ? r.computed[prop.id] : r.props[prop.id]
          values[prop.name] = this.displayValue(prop, v ?? null)
        }
        return { id: r.id, title: r.title, ...values }
      })
    }
    return { text: JSON.stringify(out, null, 1), summary: `read ${rows.length} rows`, pageId: d.pageId }
  }

  /** A stored value as Claude should see it: names instead of ids. */
  private displayValue(prop: PropertyDef, v: PropertyValue): PropertyValue {
    if (v === null || v === undefined) return null
    if (prop.options) {
      const name = (id: string): string => prop.options!.find((o) => o.id === id)?.name ?? id
      return Array.isArray(v) ? v.map(name) : name(String(v))
    }
    if (prop.type === 'relation' && Array.isArray(v)) return v.map((id) => this.names.page(id) ?? id)
    if ((prop.type === 'createdTime' || prop.type === 'editedTime') && typeof v === 'number') return new Date(v).toISOString().slice(0, 16)
    return v
  }

  private display(prop: PropertyDef, v: PropertyValue): string {
    const shown = this.displayValue(prop, v)
    if (shown === null || shown === '') return '(empty)'
    if (Array.isArray(shown)) return shown.join(', ') || '(empty)'
    if (prop.type === 'calculation' && prop.numberFormat !== 'plain' && typeof shown === 'number' && (prop.calculation?.kind ?? 'checkedShare') === 'checkedShare') {
      return `${Math.round(shown * 100)}%`
    }
    return String(shown)
  }

  // ---- writing ---------------------------------------------------------------

  private async createPage(parentId: string | null, title: string, icon: string | null, markdown: string | null): Promise<{ text: string; summary: string; pageId: string }> {
    if (parentId) this.page(parentId)
    this.requireWrite(parentId)
    const blocks = markdown ? await this.toBlocks(markdown) : []
    const page = await this.withChange(parentId ? [parentId] : [], true, () => {
      const p = this.ws.createPage(parentId, title, 'claude')
      return this.ws.claudeChange(p.id, () => {
        if (icon) this.ws.updatePage(p.id, { icon }, 'claude')
        if (blocks.length) this.ws.savePageContent(p.id, JSON.stringify(blocks), 'claude')
        return p
      })
    })
    return { text: `Created "${title}" (id:${page.id}) in ${parentId ? this.path(parentId) : 'the top level'}.`, summary: `created "${title}"`, pageId: page.id }
  }

  private async writePage(id: string, markdown: string, mode: 'replace' | 'append'): Promise<{ text: string; summary: string; pageId: string }> {
    const p = this.page(id)
    if (p.kind === 'database') throw new ToolError('That page is a database; use create_row or update_row.')
    this.requireWrite(id)
    const blocks = await this.toBlocks(markdown)
    await this.withChange([id], false, () =>
      this.ws.claudeChange(id, () => {
        const current = this.page(id)
        const next = mode === 'replace' ? blocks : applyOps(parseBlocks(current.content), [{ op: 'insert', blocks }]).blocks
        this.ws.savePageContent(id, JSON.stringify(next), 'claude')
      })
    )
    const what = mode === 'replace' ? 'replaced the body' : `added ${blocks.length} blocks`
    return { text: `Done: ${what} of ${this.label(p)}. It can be undone from page ⋯ → Page history.`, summary: what, pageId: id }
  }

  private async editBlocks(id: string, operations: unknown): Promise<{ text: string; summary: string; pageId: string }> {
    const p = this.page(id)
    if (p.kind === 'database') throw new ToolError('That page is a database; it has no blocks to edit.')
    this.requireWrite(id)
    if (!Array.isArray(operations) || operations.length === 0) throw new ToolError('operations must be a non-empty list.')
    // Markdown in the operations is turned into blocks first.
    const ops: BlockOp[] = []
    for (const [n, raw] of operations.entries()) {
      if (!raw || typeof raw !== 'object') throw new ToolError(`Operation ${n + 1} must be an object.`)
      const o = { ...(raw as Record<string, unknown>) }
      if ((o.op === 'insert' || o.op === 'replace') && o.blocks === undefined) {
        if (typeof o.markdown !== 'string') throw new ToolError(`Operation ${n + 1} (${o.op}) needs "markdown" or "blocks".`)
        o.blocks = await this.host.markdownToBlocks(o.markdown)
      }
      ops.push(o as unknown as BlockOp)
    }
    let summary: string[] = []
    await this.withChange([id], false, () =>
      this.ws.claudeChange(id, () => {
        const result = applyOps(parseBlocks(this.page(id).content), ops)
        summary = result.summary
        this.ws.savePageContent(id, JSON.stringify(result.blocks), 'claude')
      })
    )
    return { text: `Done on ${this.label(p)}: ${summary.join('; ')}. It can be undone from page ⋯ → Page history.`, summary: summary.join('; '), pageId: id }
  }

  private async updatePage(id: string, title: string | null, icon: string | null): Promise<{ text: string; summary: string; pageId: string }> {
    const p = this.page(id)
    this.requireWrite(id)
    if (title === null && icon === null) throw new ToolError('Give a title and/or an icon.')
    await this.withChange([id], true, () =>
      this.ws.claudeChange(id, () =>
        this.ws.updatePage(id, { ...(title !== null ? { title } : {}), ...(icon !== null ? { icon: icon || null } : {}) }, 'claude')
      )
    )
    return { text: `Updated ${this.label(p)}.`, summary: title !== null ? `renamed to "${title}"` : 'changed icon', pageId: id }
  }

  private async createRow(idOrPage: string, a: Record<string, unknown>): Promise<{ text: string; summary: string; pageId: string }> {
    const d = this.database(idOrPage)
    this.requireWrite(d.pageId)
    let templateId: string | null | undefined
    const tName = optStr(a, 'template')
    if (tName !== null) {
      if (tName === '') templateId = null
      else {
        const q = this.ws.queryDatabase(d.id)
        const t = q.templates.find((t) => t.id === tName || fold(t.title) === fold(tName))
        if (!t) throw new ToolError(`No template named "${tName}". Templates: ${q.templates.map((t) => t.title || 'Untitled').join(', ') || 'none'}.`)
        templateId = t.id
      }
    }
    const markdown = optStr(a, 'markdown')
    const blocks = markdown ? await this.toBlocks(markdown) : null
    const title = optStr(a, 'title')
    const row = await this.withChange([d.pageId], true, () => {
      const props = this.toStored(d, a.properties)
      const page = this.ws.createRow(d.id, { ...(title !== null ? { title } : {}), props, ...(templateId !== undefined ? { templateId } : {}) }, 'claude')
      if (blocks) this.ws.claudeChange(page.id, () => this.ws.savePageContent(page.id, JSON.stringify(blocks), 'claude'))
      else this.ws.history.snapshot(page.id, 'claude', 'claude')
      return page
    })
    return { text: `Added "${row.title || 'Untitled'}" (id:${row.id}) to ${this.names.database(d.id)}.`, summary: `added row "${row.title}"`, pageId: row.id }
  }

  private async updateRow(id: string, title: string | null, properties: unknown): Promise<{ text: string; summary: string; pageId: string }> {
    const p = this.page(id)
    if (!p.databaseId) throw new ToolError(`${this.label(p)} is not a database row.`)
    this.requireWrite(id)
    const d = this.ws.databases.get(p.databaseId)
    await this.withChange([id, d.pageId], title !== null, () =>
      this.ws.claudeChange(id, () => {
        const values = this.toStored(d, properties, true)
        if (title !== null) this.ws.updatePage(id, { title }, 'claude')
        for (const [propId, v] of Object.entries(values)) this.ws.setRowProp(id, propId, v, 'claude')
      })
    )
    return { text: `Updated ${this.label(this.page(id))}.`, summary: 'updated row', pageId: id }
  }

  private async trashPage(id: string): Promise<{ text: string; summary: string; pageId: string }> {
    const p = this.page(id)
    this.requireWrite(id)
    // Everything inside goes too, so Claude must be allowed to edit all of it.
    for (const sub of this.ws.pages.descendants(id)) {
      if (this.ws.claudeAccessOf(sub).access !== 'write') {
        const s = this.ws.getPage(sub)
        throw new ToolError(`${this.label(p)} contains ${s ? this.label(s) : 'a page'}, which is read-only for Claude, so it can't go to the trash.`)
      }
    }
    await this.withChange([id], true, () => this.ws.trashPage(id, 'claude'))
    return { text: `Moved ${this.label(p)} to the trash (restorable for ${this.ws.settings.trash.days} days).`, summary: 'moved to trash', pageId: id }
  }

  /** Column name → value as Claude gives it, to property id → stored value. */
  private toStored(d: Database, properties: unknown, allowNull = false): Record<string, PropertyValue> {
    if (properties === undefined || properties === null) return {}
    if (typeof properties !== 'object' || Array.isArray(properties)) throw new ToolError('properties must be an object of column name → value.')
    const out: Record<string, PropertyValue> = {}
    for (const [name, raw] of Object.entries(properties as Record<string, unknown>)) {
      const prop = d.properties.find((p) => p.id === name) ?? d.properties.find((p) => fold(p.name) === fold(name))
      if (!prop) throw new ToolError(`No column "${name}". Columns: ${d.properties.map((p) => p.name).join(', ')}.`)
      if (prop.type === 'title') throw new ToolError(`Use "title" to set "${prop.name}".`)
      if (['createdTime', 'editedTime', 'calculation'].includes(prop.type)) throw new ToolError(`"${prop.name}" is calculated by the app and can't be set.`)
      if (raw === null || raw === '') {
        if (!allowNull && raw === null) continue
        out[prop.id] = prop.type === 'multiSelect' || prop.type === 'relation' ? [] : prop.type === 'checkbox' ? false : null
        continue
      }
      out[prop.id] = this.convert(d, prop, raw)
    }
    return out
  }

  private convert(d: Database, prop: PropertyDef, raw: unknown): PropertyValue {
    const bad = (): never => {
      throw new ToolError(`"${prop.name}" (${prop.type}) can't take ${JSON.stringify(raw)}.`)
    }
    const list = (): string[] => (Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split(',').map((s) => s.trim()).filter(Boolean) : bad())
    switch (prop.type) {
      case 'text':
      case 'url':
        return typeof raw === 'string' || typeof raw === 'number' ? String(raw) : bad()
      case 'number': {
        const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(',', '.')) : NaN
        return Number.isFinite(n) ? n : bad()
      }
      case 'checkbox':
        return raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : bad()
      case 'date':
        return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(raw) ? raw : bad()
      case 'select':
      case 'status': {
        if (typeof raw !== 'string') return bad()
        return this.option(d, prop, raw)
      }
      case 'multiSelect':
        return [...new Set(list().map((n) => this.option(d, prop, n)))]
      case 'relation': {
        const target = prop.relation?.databaseId
        if (!target) return bad()
        const rows = this.ws.databases.rowPages(target)
        return [
          ...new Set(
            list().map((v) => {
              const byId = rows.find((r) => r.id === v)
              if (byId) return byId.id
              const same = rows.filter((r) => fold(r.title.trim()) === fold(v.trim()))
              if (same.length === 1) return same[0].id
              throw new ToolError(
                same.length > 1
                  ? `Several rows in the linked database are called "${v}"; use their ids.`
                  : `No row called "${v}" in ${this.names.database(target)}.`
              )
            })
          )
        ]
      }
      default:
        return bad()
    }
  }

  /** Option id for a name; a select or multi-select gets a new option if needed. */
  private option(d: Database, prop: PropertyDef, name: string): string {
    const found = prop.options?.find((o) => o.id === name || fold(o.name) === fold(name.trim()))
    if (found) return found.id
    if (prop.type === 'status') throw new ToolError(`"${prop.name}" has no option "${name}". Options: ${(prop.options ?? []).map((o) => o.name).join(', ')}.`)
    const added = this.ws.addOption(d.id, prop.id, name.trim())
    prop.options = [...(prop.options ?? []), added]
    return added.id
  }
}

function reqStr(a: Record<string, unknown>, key: string): string {
  const v = a[key]
  if (typeof v !== 'string' || v === '') throw new ToolError(`"${key}" is required.`)
  return v
}

function optStr(a: Record<string, unknown>, key: string): string | null {
  const v = a[key]
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') throw new ToolError(`"${key}" must be text.`)
  return v
}

function truncate(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + `\n\n[… cut off: ${text.length - MAX_TEXT} more characters]` : text
}
