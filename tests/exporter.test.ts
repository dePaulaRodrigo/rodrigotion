import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { Workspace } from '@core/workspace'
import { applyPendingRestore, exportWorkspace, restorePending, stageRestore } from '@core/exporter'

let dir: string
let out: string
let ws: Workspace

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rubicon-export-test-'))
  out = mkdtempSync(join(tmpdir(), 'rubicon-export-out-'))
  ws = Workspace.open(dir)
})

afterEach(() => {
  ws.close()
  rmSync(dir, { recursive: true, force: true })
  rmSync(out, { recursive: true, force: true })
})

const para = (text: string): string => JSON.stringify([{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] }])

describe('whole-workspace export', () => {
  it('holds the database, files, settings and a readable copy of every page', async () => {
    const lessons = ws.createPage(null, 'Lessons')
    ws.savePageContent(lessons.id, para('All my lessons'))
    const one = ws.createPage(lessons.id, 'Lesson 1: food/drink')
    ws.savePageContent(one.id, para('Talk about breakfast'))
    ws.createPage(lessons.id, 'Lesson 1: food/drink') // same title twice
    const d = ws.createDatabase(null, false, 'Students')
    const level = ws.addProperty(d.id, 'select', 'Level')
    const b1 = ws.addOption(d.id, level.id, 'B1')
    const row = ws.createRow(d.id, { title: 'Ana' })
    ws.setRowProp(row.id, level.id, b1.id)
    const pic = ws.storeFile('cat.png', new Uint8Array([1, 2, 3, 4]))

    const target = join(out, 'backup.zip')
    const result = await exportWorkspace(ws, target)
    expect(existsSync(`${target}.partial`)).toBe(false)
    const zip = unzipSync(readFileSync(target))
    const names = Object.keys(zip)
    expect(names).toContain('workspace.db')
    expect(names).toContain('README.txt')
    expect(names).toContain('settings.json')
    expect(names).toContain(`files/${pic.url.split('/').pop()}`)
    expect(new TextDecoder().decode(zip['pages/Lessons.md'])).toContain('All my lessons')
    expect(new TextDecoder().decode(zip['pages/Lessons/Lesson 1 food drink.md'])).toContain('Talk about breakfast')
    expect(names).toContain('pages/Lessons/Lesson 1 food drink (2).md')
    const ana = names.find((n) => n.endsWith('/Ana.md'))!
    expect(new TextDecoder().decode(zip[ana])).toContain('**Level:** B1')
    expect(result.files).toBe(1)
  })

  it('restores an export after a restart, keeping what was there before', async () => {
    const page = ws.createPage(null, 'Kept in the export')
    const target = join(out, 'backup.zip')
    await exportWorkspace(ws, target)
    ws.createPage(null, 'Made after the export')
    ws.trashPage(page.id)

    await stageRestore(dir, target)
    expect(restorePending(dir)).toBe(true)
    ws.close()
    const kept = applyPendingRestore(dir)!
    expect(existsSync(join(kept, 'workspace.db'))).toBe(true)
    ws = Workspace.open(dir)
    const titles = ws.listTree().map((p) => p.title)
    expect(titles).toContain('Kept in the export')
    expect(titles).not.toContain('Made after the export')
    expect(applyPendingRestore(dir)).toBeNull()
  })

  it('leaves no page out: templates, and pages whose place is broken, go in too', async () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    ws.createTemplate(d.id)
    const a = ws.createPage(null, 'Loop A')
    const b = ws.createPage(a.id, 'Loop B')
    // Damaged data: A and B are each other's parent, so no walk from the top reaches them.
    ws.db.prepare('UPDATE pages SET parent_id = ? WHERE id = ?').run(b.id, a.id)
    const target = join(out, 'backup.zip')
    const result = await exportWorkspace(ws, target)
    const names = Object.keys(unzipSync(readFileSync(target)))
    expect(names.some((n) => n.endsWith('(template).md'))).toBe(true)
    expect(names.some((n) => n.startsWith('pages/Pages without a place/') && n.includes('Loop'))).toBe(true)
    const live = (ws.db.prepare('SELECT COUNT(*) AS n FROM pages WHERE trashed_at IS NULL').get() as { n: number }).n
    expect(result.pages).toBe(live)
  })

  it('refuses to restore an export whose database is damaged', async () => {
    const bad = join(out, 'damaged.zip')
    writeFileSync(bad, zipSync({ 'workspace.db': strToU8('SQLite format 3\u0000 but not really a database') }))
    await expect(stageRestore(dir, bad)).rejects.toThrow(/damaged/)
    expect(restorePending(dir)).toBe(false)
  })

  it('refuses a zip that is not an export, and never writes outside the folder', async () => {
    const bad = join(out, 'bad.zip')
    writeFileSync(bad, zipSync({ 'notes.txt': strToU8('hi') }))
    await expect(stageRestore(dir, bad)).rejects.toThrow(/isn't a Rubicon export/)
    expect(restorePending(dir)).toBe(false)

    const sneaky = join(out, 'sneaky.zip')
    writeFileSync(sneaky, zipSync({ 'workspace.db': strToU8('x'), 'files/../../evil.txt': strToU8('x') }))
    // Its database is fake, so it's refused too; either way nothing lands outside.
    await expect(stageRestore(dir, sneaky)).rejects.toThrow(/damaged/)
    expect(existsSync(join(dir, '..', 'evil.txt'))).toBe(false)
    expect(existsSync(join(dir, '.restore-pending'))).toBe(false)
  })
})
