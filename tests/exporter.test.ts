import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

    stageRestore(dir, target)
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

  it('refuses a zip that is not an export, and never writes outside the folder', () => {
    const bad = join(out, 'bad.zip')
    writeFileSync(bad, zipSync({ 'notes.txt': strToU8('hi') }))
    expect(() => stageRestore(dir, bad)).toThrow(/isn't a Rubicon export/)
    expect(restorePending(dir)).toBe(false)

    const sneaky = join(out, 'sneaky.zip')
    writeFileSync(sneaky, zipSync({ 'workspace.db': strToU8('x'), 'files/../../evil.txt': strToU8('x') }))
    stageRestore(dir, sneaky)
    expect(existsSync(join(dir, '..', 'evil.txt'))).toBe(false)
    expect(readdirSync(join(dir, '.restore-pending'))).toEqual(['workspace.db'])
  })
})
