import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Workspace } from '@core/workspace'
import { isoWeek } from '@core/backups'

const DAY = 24 * 60 * 60 * 1000

let dir: string
let clock: number
let ws: Workspace

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rodrigotion-test-'))
  clock = new Date(2026, 10, 25, 12, 0, 0).getTime()
  ws = Workspace.open(dir, { now: () => clock })
})

afterEach(() => {
  ws.close()
  rmSync(dir, { recursive: true, force: true })
})

const titles = (parentId: string | null) =>
  ws.listTree().filter((p) => p.parentId === parentId).map((p) => p.title)

describe('pages', () => {
  it('creates, nests and renames pages', () => {
    const a = ws.createPage(null, 'Lessons')
    const b = ws.createPage(a.id, 'Food')
    ws.createPage(a.id, 'Travel')
    ws.updatePage(b.id, { title: 'Food & cooking', icon: '🍳' })

    expect(titles(null)).toEqual(['Lessons'])
    expect(titles(a.id)).toEqual(['Food & cooking', 'Travel'])
    expect(ws.getPage(b.id)?.icon).toBe('🍳')
    expect(ws.pages.ancestry(b.id).map((p) => p.title)).toEqual(['Lessons', 'Food & cooking'])
  })

  it('keeps titles on one line', () => {
    const p = ws.createPage(null, 'one\ntwo')
    expect(p.title).toBe('one two')
  })

  it('reorders and moves pages', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(null, 'B')
    const c = ws.createPage(null, 'C')
    ws.movePage(c.id, null, a.id)
    expect(titles(null)).toEqual(['C', 'A', 'B'])
    ws.movePage(c.id, null, null)
    expect(titles(null)).toEqual(['A', 'B', 'C'])
    ws.movePage(b.id, a.id, null)
    expect(titles(null)).toEqual(['A', 'C'])
    expect(titles(a.id)).toEqual(['B'])
  })

  it('survives many reorders in the same gap', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(null, 'B')
    for (let i = 0; i < 80; i++) {
      const p = ws.createPage(null, `x${i}`)
      ws.movePage(p.id, null, b.id)
    }
    const list = titles(null)
    expect(list[0]).toBe('A')
    expect(list[list.length - 1]).toBe('B')
    expect(new Set(ws.listTree().map((p) => p.position)).size).toBe(82)
    void a
  })

  it('refuses to move a page inside itself', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(a.id, 'B')
    expect(() => ws.movePage(a.id, b.id, null)).toThrow()
    expect(() => ws.movePage(a.id, a.id, null)).toThrow()
  })
})

describe('trash', () => {
  it('trashes a page with its sub-pages and restores them together', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(a.id, 'B')
    ws.createPage(b.id, 'C')
    ws.trashPage(a.id)

    expect(ws.listTree()).toHaveLength(0)
    const trash = ws.listTrash()
    expect(trash).toHaveLength(1)
    expect(trash[0].descendantCount).toBe(2)
    expect(trash[0].daysLeft).toBe(30)

    ws.restorePage(a.id)
    expect(ws.listTree()).toHaveLength(3)
    expect(titles(b.id)).toEqual(['C'])
  })

  it('empties the trash for good, leaving other pages alone', () => {
    const keep = ws.createPage(null, 'Keep')
    const a = ws.createPage(null, 'A')
    ws.createPage(a.id, 'A child')
    const b = ws.createPage(null, 'B')
    const d = ws.createDatabase(null, false, 'Old table')
    ws.createRow(d.id, { title: 'row' })
    ws.trashPage(a.id)
    ws.trashPage(b.id)
    ws.trashPage(d.pageId)
    expect(ws.emptyTrash()).toBe(5)
    expect(ws.listTrash()).toEqual([])
    expect(ws.getPage(a.id)).toBeNull()
    expect(ws.listTree().map((p) => p.title)).toEqual(['Keep'])
    expect(ws.getPage(keep.id)?.title).toBe('Keep')
    expect(ws.emptyTrash()).toBe(0)
  })

  it('restores to the top level when the parent is gone', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(a.id, 'B')
    ws.trashPage(b.id)
    ws.trashPage(a.id)
    ws.restorePage(b.id)
    expect(titles(null)).toEqual(['B'])
  })

  it('a sub-page trashed earlier stays trashed when its parent is restored', () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(a.id, 'B')
    ws.trashPage(b.id)
    ws.trashPage(a.id)
    ws.restorePage(a.id)
    expect(titles(a.id)).toEqual([])
    expect(ws.listTrash().map((t) => t.title)).toEqual(['B'])
  })

  it('deletes forever and purges after 30 days', async () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(null, 'B')
    ws.trashPage(a.id)
    ws.trashPage(b.id)
    ws.deleteForever(a.id)
    expect(ws.getPage(a.id)).toBeNull()

    clock += 29 * DAY
    expect((await ws.maintenance()).purged).toEqual([])
    clock += 2 * DAY
    expect((await ws.maintenance()).purged).toEqual([b.id])
    expect(ws.getPage(b.id)).toBeNull()
  })

  it('refuses to edit a trashed page', () => {
    const a = ws.createPage(null, 'A')
    ws.trashPage(a.id)
    expect(() => ws.updatePage(a.id, { title: 'x' })).toThrow()
    expect(() => ws.createPage(a.id, 'child')).toThrow()
  })
})

describe('usage log', () => {
  it('records what happens', () => {
    const a = ws.createPage(null, 'A')
    ws.updatePage(a.id, { title: 'B' })
    ws.logEvent('page_time', a.id, { ms: 5000 })
    const types = ws.events.recent().map((e) => e.type)
    expect(types).toEqual(['page_time', 'page_rename', 'page_create'])
  })

  it('records nothing while paused', () => {
    ws.events.enabled = false
    ws.createPage(null, 'A')
    expect(ws.events.recent()).toHaveLength(0)
  })

  it('folds old events into daily totals without double counting', () => {
    const a = ws.createPage(null, 'A')
    ws.logEvent('page_time', a.id, { ms: 1000 })
    ws.logEvent('page_time', a.id, { ms: 2500 })
    clock += 800 * DAY
    expect(ws.events.compact(730)).toBe(3)
    expect(ws.events.compact(730)).toBe(0)
    const row = ws.db
      .prepare("SELECT count, total_ms FROM event_daily WHERE type = 'page_time'")
      .get() as { count: number; total_ms: number }
    expect(row).toEqual({ count: 2, total_ms: 3500 })
  })
})

describe('cleaning up', () => {
  const OLD = 3 * 24 * 60 * 60 * 1000
  const age = (url: string, ms: number): void => {
    const path = join(dir, 'files', url.split('/').pop()!)
    const t = new Date(Date.now() - ms)
    utimesSync(path, t, t)
  }
  const exists = (url: string): boolean => existsSync(join(dir, 'files', url.split('/').pop()!))
  const image = (url: string): string => JSON.stringify([{ id: 'i', type: 'image', props: { url }, children: [] }])

  it('deletes pictures nothing uses any more, keeping ones in pages, old versions, icons and fresh uploads', () => {
    const inPage = ws.storeFile('a.png', new Uint8Array([1]))
    const inHistoryOnly = ws.storeFile('b.png', new Uint8Array([2]))
    const asIcon = ws.storeFile('c.png', new Uint8Array([3]))
    const unused = ws.storeFile('d.png', new Uint8Array([4]))
    const fresh = ws.storeFile('e.png', new Uint8Array([5]))
    const p = ws.createPage(null, 'Lesson')
    ws.savePageContent(p.id, image(inHistoryOnly.url))
    ws.endEditingSession(p.id) // history now has the version with b.png
    ws.savePageContent(p.id, image(inPage.url))
    ws.endEditingSession(p.id)
    ws.updatePage(p.id, { icon: asIcon.url })
    for (const f of [inPage, inHistoryOnly, asIcon, unused]) age(f.url, OLD)
    expect(ws.removeUnusedFiles()).toBe(1)
    expect(exists(unused.url)).toBe(false)
    for (const f of [inPage, inHistoryOnly, asIcon, fresh]) expect(exists(f.url)).toBe(true)
  })

  it('empty trash takes the pages\' pictures and their databases with them', async () => {
    const pic = ws.storeFile('a.png', new Uint8Array([1, 2]))
    const host = ws.createPage(null, 'Host')
    ws.savePageContent(host.id, image(pic.url))
    const inline = ws.createDatabase(host.id, true, 'Inline')
    ws.createRow(inline.id, { title: 'row' })
    age(pic.url, OLD)
    ws.trashPage(host.id)
    expect(exists(pic.url)).toBe(true) // still in the trash: kept
    expect(ws.removeUnusedFiles()).toBe(0)
    ws.emptyTrash()
    // The pictures go just after (in the app: in the background, pausing as it goes).
    expect(await ws.removeUnusedFilesAsync()).toBe(1)
    expect(exists(pic.url)).toBe(false)
    expect((ws.db.prepare('SELECT COUNT(*) AS n FROM databases').get() as { n: number }).n).toBe(0)
  })

  it('the 30-day clean-up removes the history of pages inside the trashed one too', async () => {
    const a = ws.createPage(null, 'A')
    const b = ws.createPage(a.id, 'B')
    ws.savePageContent(b.id, image('rodrigotion-file://file/' + 'f'.repeat(64) + '.png'))
    ws.endEditingSession(b.id)
    ws.trashPage(a.id)
    clock += 31 * DAY
    await ws.maintenance()
    expect((ws.db.prepare('SELECT COUNT(*) AS n FROM page_history').get() as { n: number }).n).toBe(0)
  })
})

describe('backups and settings', () => {
  it('makes one daily and one weekly backup, readable as a database', async () => {
    ws.createPage(null, 'Keep me')
    const made = await ws.backups.runIfDue()
    expect(made.map((b) => b.kind)).toEqual(['daily', 'weekly'])
    expect(await ws.backups.runIfDue()).toEqual([])

    const copy = new DatabaseSync(join(made[0].path, 'workspace.db'))
    const row = copy.prepare('SELECT title FROM pages').get() as { title: string }
    copy.close()
    expect(row.title).toBe('Keep me')
    expect(existsSync(join(made[0].path, 'settings.json'))).toBe(true)
  })

  it('puts pictures in backups without copying them again (each takes space once)', async () => {
    const pic = ws.storeFile('pic.png', new Uint8Array([9, 8, 7, 6]))
    const name = pic.url.split('/').pop()!
    const made = await ws.backups.runIfDue()
    const inBackup = join(made[0].path, 'files', name)
    expect([...readFileSync(inBackup)]).toEqual([9, 8, 7, 6])
    // Same file on disk as the data folder's (a hard link), not a copy.
    expect(statSync(inBackup).ino).toBe(statSync(join(dir, 'files', name)).ino)
    expect(statSync(inBackup).nlink).toBeGreaterThanOrEqual(3)
  })

  it('turns picture copies in older backups into shared links', async () => {
    const pic = ws.storeFile('pic.png', new Uint8Array([4, 4, 4]))
    const name = pic.url.split('/').pop()!
    const made = await ws.backups.runIfDue()
    // An old-style backup: its own copy of the picture.
    const inBackup = join(made[0].path, 'files', name)
    rmSync(inBackup)
    writeFileSync(inBackup, new Uint8Array([4, 4, 4]))
    expect(statSync(inBackup).ino).not.toBe(statSync(join(dir, 'files', name)).ino)
    expect(ws.backups.shareOldCopies()).toBe(1)
    expect(statSync(inBackup).ino).toBe(statSync(join(dir, 'files', name)).ino)
    expect([...readFileSync(inBackup)]).toEqual([4, 4, 4])
  })

  it('keeps only the newest 14 daily backups', async () => {
    for (let i = 0; i < 20; i++) {
      await ws.backups.runIfDue()
      clock += DAY
    }
    const list = ws.backups.list()
    expect(list.filter((b) => b.kind === 'daily')).toHaveLength(14)
    expect(list.filter((b) => b.kind === 'weekly').length).toBeLessThanOrEqual(13)
  })

  it('labels ISO weeks', () => {
    expect(isoWeek(new Date(2026, 10, 25).getTime())).toBe('2026-W48')
    expect(isoWeek(new Date(2027, 0, 1).getTime())).toBe('2026-W53')
  })

  it('fills in missing settings and survives a broken file', () => {
    ws.close()
    const file = join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ trash: { days: 10 }, unknown: 1 }))
    ws = Workspace.open(dir, { now: () => clock })
    expect(ws.settings.trash.days).toBe(10)
    expect(ws.settings.history.days).toBe(30)
    expect(JSON.parse(readFileSync(file, 'utf8')).unknown).toBeUndefined()

    ws.close()
    writeFileSync(file, '{ not json')
    ws = Workspace.open(dir, { now: () => clock })
    expect(ws.settings.trash.days).toBe(30)
  })

  it('keeps data after the app is killed without closing', () => {
    const a = ws.createPage(null, 'Before the crash')
    // No close(): open a second connection as a fresh start would.
    const again = Workspace.open(dir, { now: () => clock })
    expect(again.getPage(a.id)?.title).toBe('Before the crash')
    again.close()
  })
})

describe('appearance', () => {
  it('saves theme, font and zoom, and refuses unknown values', () => {
    expect(ws.settings.appearance.zoom).toBe(1)
    ws.setAppearance({ theme: 'dark', font: 'lexend', zoom: 1.25 })
    ws.close()
    ws = Workspace.open(dir, { now: () => clock })
    expect(ws.settings.appearance).toEqual({ theme: 'dark', font: 'lexend', zoom: 1.25 })
    // @ts-expect-error testing a bad value
    expect(() => ws.setAppearance({ font: 'comic-sans' })).toThrow()
    expect(() => ws.setAppearance({ zoom: 9 })).toThrow()
  })
})

describe('page content', () => {
  const doc = JSON.stringify([
    { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Lição de comida', styles: {} }], children: [] },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Talk about ', styles: {} },
        { type: 'link', href: 'https://x', content: [{ type: 'text', text: 'breakfast', styles: {} }] }
      ],
      children: [{ type: 'bulletListItem', content: [{ type: 'text', text: 'Eggs and coffee', styles: {} }], children: [] }]
    },
    {
      type: 'table',
      content: { type: 'tableContent', rows: [{ cells: [[{ type: 'text', text: 'pão', styles: {} }], { type: 'tableCell', content: [{ type: 'text', text: 'bread', styles: {} }] }] }] },
      children: []
    }
  ])

  it('saves blocks and extracts their text', () => {
    const p = ws.createPage(null, 'Food')
    ws.savePageContent(p.id, doc)
    expect(ws.getPage(p.id)?.content).toBe(doc)
    const row = ws.db.prepare('SELECT page_text FROM pages WHERE id = ?').get(p.id) as { page_text: string }
    expect(row.page_text).toBe('Lição de comida\nTalk about breakfast\nEggs and coffee\npão | bread')
  })

  it('finds pages by title or text, ignoring accents', () => {
    const p = ws.createPage(null, 'Food')
    ws.savePageContent(p.id, doc)
    ws.createPage(null, 'Licao extra')
    const results = ws.search('licao')
    expect(results.map((r) => r.title)).toEqual(['Licao extra', 'Food'])
    expect(results[1].snippet).toContain('Lição de comida')
    expect(ws.search('COFFEE')[0].id).toBe(p.id)
    expect(ws.search('100%')).toEqual([])
  })

  it('refuses content that is not JSON', () => {
    const p = ws.createPage(null, 'x')
    expect(() => ws.savePageContent(p.id, '{oops')).toThrow()
  })

  it('logs one edit event per minute of typing', () => {
    const p = ws.createPage(null, 'x')
    for (let i = 0; i < 10; i++) {
      ws.savePageContent(p.id, '[]')
      clock += 5000
    }
    clock += 60_000
    ws.savePageContent(p.id, '[]')
    expect(ws.events.recent().filter((e) => e.type === 'page_edit')).toHaveLength(2)
  })
})

describe('files', () => {
  it('stores a file once and serves only stored names', () => {
    const data = new TextEncoder().encode('fake mp3 bytes')
    const a = ws.storeFile('Listening 1.MP3', data)
    const b = ws.storeFile('copy.mp3', data)
    expect(a.url).toBe(b.url)
    expect(a.kind).toBe('audio')
    const name = a.url.split('/').pop()!
    expect(ws.files.resolve(name)).not.toBeNull()
    expect(ws.files.resolve('../workspace.db')).toBeNull()
    expect(ws.files.resolve('a'.repeat(64) + '.mp3')).toBeNull()
  })

  it('refuses video files and empty files', () => {
    expect(() => ws.storeFile('class.mp4', new Uint8Array([1, 2, 3]))).toThrow(/YouTube/)
    expect(() => ws.storeFile('x.png', new Uint8Array())).toThrow()
  })
})

describe('history', () => {
  const body = (text: string) =>
    JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text, styles: {} }], children: [] }])

  it('records an entry after a minute without typing, and on leaving the page', () => {
    const p = ws.createPage(null, 'Lesson')
    ws.savePageContent(p.id, body('one'))
    clock += 30_000
    ws.savePageContent(p.id, body('one two'))
    expect(ws.history.snapshotIdle()).toBe(0)
    clock += 61_000
    expect(ws.history.snapshotIdle()).toBe(1)

    ws.savePageContent(p.id, body('one two three'))
    ws.endEditingSession(p.id)
    const list = ws.listHistory(p.id)
    // baseline (title only) + two editing sessions
    expect(list.map((e) => e.reason)).toEqual(['edit', 'edit', 'baseline'])
    expect(ws.getHistoryVersion(list[0].id)?.previousContent).toBe(body('one two'))
  })

  it('restores a version as a new entry, keeping the old ones', () => {
    const p = ws.createPage(null, 'Lesson')
    ws.savePageContent(p.id, body('first'))
    ws.endEditingSession(p.id)
    const first = ws.listHistory(p.id)[0]
    ws.updatePage(p.id, { title: 'Renamed' })
    ws.savePageContent(p.id, body('second'))
    ws.endEditingSession(p.id)

    const restored = ws.restoreHistory(first.id)
    expect(restored.content).toBe(body('first'))
    expect(restored.title).toBe('Lesson')
    const reasons = ws.listHistory(p.id).map((e) => e.reason)
    expect(reasons[0]).toBe('restore')
    expect(reasons).toHaveLength(4)
  })

  it('cannot be edited, and is cleaned up after 30 days (keeping the newest)', () => {
    const p = ws.createPage(null, 'Lesson')
    ws.savePageContent(p.id, body('a'))
    ws.endEditingSession(p.id)
    ws.savePageContent(p.id, body('b'))
    ws.endEditingSession(p.id)
    expect(() => ws.db.exec("UPDATE page_history SET title = 'hacked'")).toThrow(/cannot be changed/)
    clock += 31 * DAY
    ws.history.purge(30)
    expect(ws.listHistory(p.id)).toHaveLength(1)
  })

  it("records Claude's change separately so it can be undone", () => {
    const p = ws.createPage(null, 'Worksheet')
    ws.savePageContent(p.id, body('mine'))
    ws.claudeChange(p.id, () => ws.savePageContent(p.id, body('claude wrote this'), 'claude'))
    const list = ws.listHistory(p.id)
    expect(list[0].actor).toBe('claude')
    expect(ws.getHistoryVersion(list[1].id)?.content).toBe(body('mine'))
  })

  it('goes away with a page deleted forever', () => {
    const p = ws.createPage(null, 'x')
    ws.savePageContent(p.id, body('a'))
    ws.endEditingSession(p.id)
    ws.trashPage(p.id)
    ws.deleteForever(p.id)
    expect(ws.listHistory(p.id)).toEqual([])
  })
})

describe('import', () => {
  it('names pages from Notion file names and nests sub-pages', async () => {
    const { zipSync, strToU8 } = await import('fflate')
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const zip = zipSync({
      'Food 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md': strToU8('# Food\n\n![](Food%201a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/pic.png)\n'),
      'Food 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/pic.png': png,
      'Food 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/Breakfast ffffffffffffffffffffffffffffffff.html': strToU8('<img src="pic.png">'),
      'Food 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/Breakfast ffffffffffffffffffffffffffffffff/pic.png': png
    })
    const docs = ws.prepareImport([{ path: 'Export.zip', data: zip }])
    expect(docs.map((d) => [d.title, d.kind, d.parentKey !== null])).toEqual([
      ['Food', 'markdown', false],
      ['Breakfast', 'html', true]
    ])
    expect(docs[1].parentKey).toBe(docs[0].key)
    expect(docs[0].text).toMatch(/!\[\]\(rodrigotion-file:\/\/file\/[0-9a-f]{64}\.png\)/)
    expect(docs[1].text).toMatch(/src="rodrigotion-file:\/\/file\/[0-9a-f]{64}\.png"/)
  })

  it('does not use an id-only file name as the title, and finds attachment: images by name', () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const md = new TextEncoder().encode('![Dolly Parton 2](attachment:7e926fe6-fa28-4033:Dolly_2.png)')
    const docs = ws.prepareImport([
      { path: '6180dfa2-9fc1-403a-8600-56aa11bb22cc.md', data: md },
      { path: 'Dolly_2.png', data: png }
    ])
    expect(docs[0].title).toBe('Untitled')
    expect(docs[0].text).toMatch(/!\[Dolly Parton 2\]\(rodrigotion-file:\/\/file\/[0-9a-f]{64}\.png\)/)
  })

  it('places rows of same-named databases (Notion\'s "X abcd-wxyz" folders) and groups pages of folders with no page', () => {
    const t = (s: string): Uint8Array => new TextEncoder().encode(s)
    const E = 'Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50'
    const A = '36d7842b6c3f4adaabb965821f10ed50'
    const B = '6e601869cd054d4ba3baaab2705628e2'
    const C = 'a67639a567eb4def8d2132a326fca084'
    const docs = ws.prepareImport([
      { path: `${E}/Thiago a5fdef931dcc4b48afcbf6d0b8673b0a.html`, data: t('<p>Thiago</p>') },
      { path: `${E}/Thiago/Classes & Content ${A}_all.csv`, data: t('Name\nAging\n') },
      { path: `${E}/Thiago/Classes & Content/Aging 1111111111111111111111111111aaaa.html`, data: t('<p>a</p>') },
      { path: `${E}/Thiago/Classes & Content (1) ${B}_all.csv`, data: t('Name\nAging\n') },
      { path: `${E}/Thiago/Classes & Content (1)/Aging 2222222222222222222222222222bbbb.html`, data: t('<p>b</p>') },
      { path: `${E}/Thiago/Classes & Content (1) ${C}_all.csv`, data: t('Name\nAging\n') },
      { path: `${E}/Thiago/Classes & Content (1) a676-a084/Aging 3333333333333333333333333333cccc.html`, data: t('<p>c</p>') },
      // Rows of a database whose own page isn't in the export.
      { path: `${E}/Classes & Content/Pronouns 86a704d606fc4302bed9156080d5ed2f.html`, data: t('<p>p</p>') },
      // A PDF attached to a page is not a page.
      { path: `${E}/attachments/abc/notes.pdf`, data: t('%PDF-1.4') }
    ])
    const byPath = (end: string) => docs.find((d) => d.key.endsWith(end))!
    expect(byPath('Aging 1111111111111111111111111111aaaa').parentKey).toBe(`${E}/Thiago/Classes & Content ${A}`)
    expect(byPath('Aging 2222222222222222222222222222bbbb').parentKey).toBe(`${E}/Thiago/Classes & Content (1) ${B}`)
    expect(byPath('Aging 3333333333333333333333333333cccc').parentKey).toBe(`${E}/Thiago/Classes & Content (1) ${C}`)
    // The export's outer folder becomes one "Notion import" page holding everything.
    const outer = docs.find((d) => d.key === E)!
    expect(outer.title).toBe('Notion import')
    expect(outer.parentKey).toBeNull()
    expect(byPath('Thiago a5fdef931dcc4b48afcbf6d0b8673b0a').parentKey).toBe(E)
    const holder = docs.find((d) => d.key === `${E}/Classes & Content`)!
    expect(holder.title).toBe('Classes & Content')
    expect(holder.parentKey).toBe(E)
    expect(byPath('Pronouns 86a704d606fc4302bed9156080d5ed2f').parentKey).toBe(holder.key)
    expect(docs.some((d) => d.kind === 'pdf')).toBe(false)
    expect(docs[0].key).toBe(E) // parents come first
  })

  it('makes one "Notion import" page for an unzipped export folder, and one page named after any other folder', () => {
    const t = (s: string): Uint8Array => new TextEncoder().encode(s)
    const outer = '59cb9186-20ab-4585-8207-4d2dc03d11ef_Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50'
    const inner = 'Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50'
    const docs = ws.prepareImport([
      { path: `${outer}/${inner}/Aline f7286ee1b27d4c9a9deacf3cca14abaa.html`, data: t('<p>a</p>') },
      { path: `${outer}/${inner}/Bruno 11329c626442802aa621e9bca5749f79.html`, data: t('<p>b</p>') }
    ])
    const tops = docs.filter((d) => d.parentKey === null)
    expect(tops.map((d) => d.title)).toEqual(['Notion import'])
    expect(docs.filter((d) => d.parentKey === tops[0].key).map((d) => d.title).sort()).toEqual(['Aline', 'Bruno'])

    const lessons = ws.prepareImport([
      { path: 'Lessons/Food.md', data: t('# Food') },
      { path: 'Lessons/Travel.md', data: t('# Travel') }
    ])
    expect(lessons.filter((d) => d.parentKey === null).map((d) => d.title)).toEqual(['Lessons'])
  })

  it('leaves web links and missing files alone', () => {
    const md = new TextEncoder().encode('[site](https://example.com) ![](missing.png)')
    const [doc] = ws.prepareImport([{ path: 'notes.md', data: md }])
    expect(doc.text).toBe('[site](https://example.com) ![](missing.png)')
  })
})
