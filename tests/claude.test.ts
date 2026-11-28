import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '@core/workspace'
import { ClaudeConnector, TOOLS, type ConnectorHost } from '@core/claude/connector'
import { McpServer } from '@core/claude/mcp'
import { applyOps } from '@core/claude/blockEdit'
import { blocksToMarkdown, type Block } from '@core/claude/markdown'

let dir: string
let clock: number
let ws: Workspace
let claude: ClaudeConnector
let changes: { pageIds: string[]; tree: boolean }[]
let flushed: string[][]

/** Stands in for the window: each Markdown line becomes a paragraph (or heading). */
const host: ConnectorHost = {
  markdownToBlocks: async (md) =>
    md
      .split('\n')
      .filter((l) => l.trim())
      .map((l) =>
        l.startsWith('## ')
          ? { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: l.slice(3), styles: {} }] }
          : { type: 'paragraph', content: [{ type: 'text', text: l, styles: {} }] }
      ),
  beforeWrite: async (ids) => {
    flushed.push(ids)
  },
  afterWrite: (c) => {
    changes.push(c)
  }
}

const para = (id: string, text: string, props: Record<string, unknown> = {}): Block => ({
  id,
  type: 'paragraph',
  props,
  content: [{ type: 'text', text, styles: {} }],
  children: []
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rodrigotion-claude-'))
  clock = new Date(2026, 10, 26, 9, 0, 0).getTime()
  ws = Workspace.open(dir, { now: () => (clock += 1000) })
  claude = new ClaudeConnector(ws, host)
  changes = []
  flushed = []
})
afterEach(() => {
  ws.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('Claude access', () => {
  it('is read-only by default and inherits from the page above', () => {
    const lessons = ws.createPage(null, 'Lessons')
    const food = ws.createPage(lessons.id, 'Food')
    const area = ws.createPage(null, "Claude's Page")
    const draft = ws.createPage(area.id, 'Draft')
    ws.setClaudeAccess(area.id, 'write')
    expect(ws.claudeAccessOf(food.id)).toEqual({ access: 'read', decidedBy: null })
    expect(ws.claudeAccessOf(draft.id)).toEqual({ access: 'write', decidedBy: area.id })
    ws.setClaudeAccess(draft.id, 'read')
    expect(ws.claudeAccessOf(draft.id).access).toBe('read')
    ws.setClaudeSettings({ defaultAccess: 'write' })
    expect(ws.claudeAccessOf(food.id).access).toBe('write')
    expect(() => ws.setClaudeAccess(food.id, 'everything' as never)).toThrow()
  })

  it('refuses every kind of change to a read-only page, and records the refusal', async () => {
    const lesson = ws.createPage(null, 'Food lesson')
    ws.savePageContent(lesson.id, JSON.stringify([para('a', 'Original text')]))
    const before = ws.getPage(lesson.id)!.content
    const attempts = [
      claude.call('write_page', { page_id: lesson.id, markdown: 'hacked', mode: 'replace' }),
      claude.call('edit_blocks', { page_id: lesson.id, operations: [{ op: 'delete', id: 'a' }] }),
      claude.call('update_page', { page_id: lesson.id, title: 'Renamed' }),
      claude.call('create_page', { parent_id: lesson.id, title: 'Inside' }),
      claude.call('trash_page', { page_id: lesson.id }),
      claude.call('create_page', { title: 'Top level' })
    ]
    for (const r of await Promise.all(attempts)) {
      expect(r.isError).toBe(true)
      expect(r.text).toMatch(/read-only|top level/)
    }
    const after = ws.getPage(lesson.id)!
    expect(after.content).toBe(before)
    expect(after.title).toBe('Food lesson')
    expect(after.trashedAt).toBeNull()
    expect(ws.listTree()).toHaveLength(1)
    const log = ws.claudeActivity()
    expect(log).toHaveLength(6)
    expect(log.every((a) => !a.ok)).toBe(true)
  })

  it('does nothing when the connector is turned off', async () => {
    ws.createPage(null, 'Lessons')
    ws.setClaudeSettings({ enabled: false })
    const r = await claude.call('list_pages', {})
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/turned off/)
  })

  it("won't trash a writable page that holds a read-only one", async () => {
    const area = ws.createPage(null, 'Area')
    ws.setClaudeAccess(area.id, 'write')
    const kept = ws.createPage(area.id, 'Keep')
    ws.setClaudeAccess(kept.id, 'read')
    const r = await claude.call('trash_page', { page_id: area.id })
    expect(r.isError).toBe(true)
    expect(ws.getPage(area.id)!.trashedAt).toBeNull()
  })
})

describe('Claude reading', () => {
  it('lists, searches and reads pages as Markdown and as an outline', async () => {
    const lessons = ws.createPage(null, 'Lessons')
    const food = ws.createPage(lessons.id, 'Food')
    ws.savePageContent(
      food.id,
      JSON.stringify([
        { id: 'h', type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'Warm-up', styles: {} }], children: [] },
        { id: 'c', type: 'callout', props: { icon: '💡', backgroundColor: 'yellow' }, content: [{ type: 'text', text: 'Say it aloud', styles: { bold: true } }], children: [] },
        { id: 't', type: 'teacherNote', props: {}, content: [{ type: 'text', text: 'Ask about lunch', styles: {} }], children: [] },
        { id: 'l', type: 'pageLink', props: { pageId: lessons.id }, children: [] }
      ])
    )
    const list = await claude.call('list_pages', {})
    expect(list.text).toContain(`Lessons  id:${lessons.id}`)
    expect(list.text).toContain('  - Food')

    const found = await claude.call('search', { query: 'lunch' })
    expect(found.text).toContain('Food')

    const md = await claude.call('read_page', { page_id: food.id })
    expect(md.text).toContain('path: Lessons / Food')
    expect(md.text).toContain('access: read-only for Claude')
    expect(md.text).toContain('## Warm-up')
    expect(md.text).toContain('<aside>💡 **Say it aloud**</aside> <!-- background: yellow -->')
    expect(md.text).toContain('<teacher>Ask about lunch</teacher>')
    expect(md.text).toContain(`[Page: Lessons](page:${lessons.id})`)

    const outline = await claude.call('read_page', { page_id: food.id, format: 'outline' })
    expect(outline.text).toMatch(/^c {2}callout \[bg:yellow\] {2}Say it aloud$/m)
    expect(ws.claudeActivity()[0]).toMatchObject({ tool: 'read_page', ok: true, pageTitle: 'Food' })
  })

  it('turns marks, lists and tables into Markdown', () => {
    const blocks: Block[] = [
      { type: 'bulletListItem', content: [{ type: 'text', text: 'one ', styles: { italic: true } }, { type: 'link', href: 'https://x.y', content: [{ type: 'text', text: 'link', styles: {} }] }], children: [{ type: 'checkListItem', props: { checked: true }, content: 'done', children: [] }] },
      { type: 'numberedListItem', content: [{ type: 'text', text: 'a', styles: {} }] },
      { type: 'numberedListItem', content: [{ type: 'text', text: 'b', styles: {} }] },
      { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[{ type: 'text', text: 'Word', styles: {} }], [{ type: 'text', text: 'Meaning', styles: {} }]] }, { cells: [[{ type: 'text', text: 'pie', styles: {} }], [{ type: 'text', text: 'torta', styles: {} }]] }] } }
    ]
    const md = blocksToMarkdown(blocks, { page: () => null, database: () => null })
    expect(md).toContain('- *one* [link](https://x.y)')
    expect(md).toContain('1. a\n2. b')
    expect(md).toContain('| Word | Meaning |\n| --- | --- |\n| pie | torta |')
  })
})

describe('Claude writing', () => {
  it('creates and writes pages in its own area, each change undoable', async () => {
    const area = ws.createPage(null, "Claude's Page")
    ws.setClaudeAccess(area.id, 'write')
    const created = await claude.call('create_page', { parent_id: area.id, title: 'Worksheet', icon: '📝', markdown: '## Part 1\nFill the gaps' })
    expect(created.isError).toBeFalsy()
    const id = created.text.match(/id:([\w-]+)/)![1]
    const page = ws.getPage(id)!
    expect(page.icon).toBe('📝')
    expect(JSON.parse(page.content!)).toHaveLength(2)

    await claude.call('write_page', { page_id: id, markdown: 'Extra line' })
    expect(JSON.parse(ws.getPage(id)!.content!)).toHaveLength(3)
    await claude.call('write_page', { page_id: id, markdown: 'Only this', mode: 'replace' })
    expect(JSON.parse(ws.getPage(id)!.content!)).toHaveLength(1)

    const history = ws.listHistory(id)
    expect(history.filter((h) => h.actor === 'claude').length).toBeGreaterThanOrEqual(3)
    // Undo the last change: restore the entry before it.
    const previous = history[1]
    ws.restoreHistory(previous.id)
    expect(JSON.parse(ws.getPage(id)!.content!)).toHaveLength(3)

    expect(changes.some((c) => c.tree && c.pageIds.includes(area.id))).toBe(true)
    expect(flushed.some((ids) => ids.includes(id))).toBe(true)
  })

  it('edits blocks by id and keeps the rest exactly as it was', async () => {
    const page = ws.createPage(null, 'Lesson')
    ws.setClaudeAccess(page.id, 'write')
    const coloured = para('b', 'Keep my colour', { backgroundColor: 'yellow' })
    ws.savePageContent(page.id, JSON.stringify([para('a', 'Hello wrold'), coloured, para('c', 'Remove me')]))
    const r = await claude.call('edit_blocks', {
      page_id: page.id,
      operations: [
        { op: 'replace_text', find: 'wrold', replace: 'world' },
        { op: 'delete', id: 'c' },
        { op: 'insert', after: 'a', markdown: 'New line' },
        { op: 'update', id: 'a', props: { textColor: 'blue' } }
      ]
    })
    expect(r.isError).toBeFalsy()
    const blocks = JSON.parse(ws.getPage(page.id)!.content!) as Block[]
    expect(blocks.map((b) => (b.content as { text: string }[])[0].text)).toEqual(['Hello world', 'New line', 'Keep my colour'])
    expect(blocks[0].props).toEqual({ textColor: 'blue' })
    expect(blocks[2]).toEqual(coloured)
    expect(blocks[1].id).toBeTruthy()
  })

  it('changes nothing when one operation fails', async () => {
    const page = ws.createPage(null, 'Lesson')
    ws.setClaudeAccess(page.id, 'write')
    ws.savePageContent(page.id, JSON.stringify([para('a', 'Hello')]))
    const before = ws.getPage(page.id)!.content
    const r = await claude.call('edit_blocks', {
      page_id: page.id,
      operations: [{ op: 'delete', id: 'a' }, { op: 'delete', id: 'missing' }]
    })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/Operation 2/)
    expect(ws.getPage(page.id)!.content).toBe(before)
  })

  it('rejects unknown block types and gives new blocks fresh ids', () => {
    expect(() => applyOps([], [{ op: 'insert', blocks: [{ type: 'script' }] }])).toThrow(/Unknown block type/)
    const { blocks } = applyOps([para('a', 'x')], [{ op: 'insert', blocks: [{ id: 'a', type: 'paragraph', content: 'y' }] }])
    expect(blocks[1].id).not.toBe('a')
    expect(blocks[1].content).toEqual([{ type: 'text', text: 'y', styles: {} }])
  })
})

describe('Claude and databases', () => {
  it('adds and updates rows using column and option names', async () => {
    const host = ws.createPage(null, 'Students')
    ws.setClaudeAccess(host.id, 'write')
    const students = ws.createDatabase(host.id, false, 'Student list')
    const ana = ws.createRow(students.id, { title: 'Ana' })
    const d = ws.createDatabase(host.id, false, 'Class log')
    const level = ws.addProperty(d.id, 'select', 'Level')
    ws.addOption(d.id, level.id, 'B1')
    const done = ws.addProperty(d.id, 'checkbox', 'Done')
    const date = ws.addProperty(d.id, 'date', 'Date')
    const who = ws.addProperty(d.id, 'relation', 'Student', { relationDatabaseId: students.id, twoWay: true })

    const r = await claude.call('create_row', {
      database_id: d.id,
      title: 'Class 1',
      properties: { level: 'B1', Done: true, Date: '2026-11-26', Student: ['Ana'] }
    })
    expect(r.isError).toBeFalsy()
    const rowId = r.text.match(/id:([\w-]+)/)![1]
    const row = ws.getPage(rowId)!
    expect(row.props[done.id]).toBe(true)
    expect(row.props[date.id]).toBe('2026-11-26')
    expect(row.props[who.id]).toEqual([ana.id])

    // A new option is created for a select; status options are not.
    await claude.call('update_row', { row_id: rowId, properties: { Level: 'C1', Done: false } })
    const q = JSON.parse((await claude.call('query_database', { database_id: d.id })).text)
    expect(q.rows[0]).toMatchObject({ title: 'Class 1', Level: 'C1', Done: false, Student: ['Ana'] })

    const bad = await claude.call('update_row', { row_id: rowId, properties: { Nope: 1 } })
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/No column "Nope"/)
  })

  it("can't add rows to a read-only database", async () => {
    const d = ws.createDatabase(null, false, 'Conversation Classes')
    const r = await claude.call('create_row', { database_id: d.id, title: 'x' })
    expect(r.isError).toBe(true)
    expect(ws.queryDatabase(d.id).rows).toHaveLength(0)
  })
})

describe('MCP protocol', () => {
  it('answers initialize, lists tools and runs one', async () => {
    const server = new McpServer(claude, '9.9.9')
    const init = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })) as { result: { protocolVersion: string; serverInfo: { name: string } } }
    expect(init.result.protocolVersion).toBe('2025-06-18')
    expect(init.result.serverInfo.name).toBe('rodrigotion')
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    const list = (await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })) as { result: { tools: { name: string }[] } }
    expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name))
    ws.createPage(null, 'Hello')
    const call = (await server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_pages', arguments: {} } })) as {
      result: { content: { text: string }[]; isError: boolean }
    }
    expect(call.result.isError).toBe(false)
    expect(call.result.content[0].text).toContain('Hello')
    const unknown = (await server.handle({ jsonrpc: '2.0', id: 4, method: 'nope' })) as { error: { code: number } }
    expect(unknown.error.code).toBe(-32601)
  })
})

describe('usage statistics for Claude', () => {
  it('reads the usage log and shows picture icons as 🖼️', async () => {
    const page = ws.createPage(null, 'Lesson')
    ws.updatePage(page.id, { icon: 'rodrigotion-file://file/a.png' })
    ws.logEvent('page_open', page.id)
    ws.logEvent('page_time', page.id, { ms: 12 * 60000 })
    const stats = await claude.call('get_usage_stats', { period_days: 7 })
    expect(stats.isError).toBeFalsy()
    expect(stats.text).toContain('the last 7 days')
    expect(stats.text).toContain('12 min')
    expect(stats.text).toContain('Lesson')
    const list = await claude.call('list_pages', {})
    expect(list.text).toContain('🖼️ Lesson')
    expect(list.text).not.toContain('rodrigotion-file')
  })
})
