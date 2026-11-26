// Imports a Notion "Markdown & CSV" export shaped like a real student page
// (two inline databases, a Progress formula, a Status column, a linked view
// of a database elsewhere) and checks what the importer made of it.
// Run with: npm run build && xvfb-run -a node scripts/smoke-notion.mjs
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-notion-'))
const fail = (m) => {
  throw new Error(m)
}
const zip = join(dataDir, 'export.zip')
const bom = '﻿'
const checklist = `${bom}Property,1/4,2/4,3/4,4/4,Progress\nMarch / April,Yes,Yes,Yes,Yes,100%\nApril / May,Yes,No,No,No,25%\n`
const topics = [['To Be', 'A1', 'Not started'], ['Past Simple', 'A2', 'Done'], ['Can', 'A1', 'In progress'], ['Passive Voice', 'B2', 'Not started'], ['Third Conditional', 'C1', 'Not started'], ['Could', 'A2', 'Not started'], ['Used To', 'B2', 'Not started'], ['Present Perfect', 'B1', 'Not started']]
for (let i = 0; i < 24; i++) topics.push([`Topic ${i}`, ['A1', 'A2', 'B1', 'B2', 'C1'][i % 5], 'Not started'])
const content = `${bom}Content,Level,Status\n${topics.map((t) => t.join(',')).join('\n')}\n`
writeFileSync(
  zip,
  zipSync({
    'Test Student 0123456789abcdef0123456789abcdef.md': strToU8(
      '# Test Student\n\n[4 Classes a Month](Test%20Student/4%20Classes%20a%20Month%20aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.csv)\n\n## Classes & Content\n\n[2026](https://app.notion.com/p/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb?pvs=21)\n\n## Progress\n\n[Untitled](Test%20Student/Untitled%20cccccccccccccccccccccccccccccccc.csv)\n'
    ),
    'Test Student/4 Classes a Month aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.csv': strToU8(checklist),
    'Test Student/4 Classes a Month aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_all.csv': strToU8(checklist),
    'Test Student/Untitled cccccccccccccccccccccccccccccccc.csv': strToU8(content),
    'Test Student/Untitled cccccccccccccccccccccccccccccccc_all.csv': strToU8(content),
    // A class log exported on its own: the class pages sit in a folder named without the id.
    '2026 dddddddddddddddddddddddddddddddd.csv': strToU8(`${bom}Class,Date\nVerb To Be,"August 18, 2026"\nING,"September 10, 2026"\n`),
    '2026 dddddddddddddddddddddddddddddddd_all.csv': strToU8(`${bom}Class,Date\nVerb To Be,"August 18, 2026"\nING,"September 10, 2026"\n`),
    '2026/Verb To Be eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.md': strToU8('# Verb To Be\n\nDate: August 18, 2026\n\n## Warm-up\n\nI am a teacher.\n'),
    '2026/ING ffffffffffffffffffffffffffffffff.md': strToU8('# ING\n\nDate: September 10, 2026\n\nSpelling rules for -ing.\n')
  })
)

const app = await electron.launch({
  args: ['.', '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir, RODRIGOTION_IMPORT_FILES: zip }
})
const win = await app.firstWindow()
win.on('pageerror', (e) => console.error('page error:', e.message))
await win.getByText('Your workspace is empty.').waitFor()
await win.locator('.sidebar-action', { hasText: 'Import' }).click()
await win.locator('.toast', { hasText: 'Imported 2 pages' }).waitFor({ timeout: 60_000 })

const r = await win.evaluate(async () => {
  const api = window.rodrigotion
  const tree = await api.listTree()
  const page = await api.getPage(tree.find((p) => p.title === 'Test Student').id)
  const dbs = []
  for (const d of await api.listDatabases()) {
    const q = await api.queryDatabase(d.id, null)
    dbs.push({ id: d.id, title: d.title, inline: d.inline, pageId: d.pageId, props: q.database.properties, rows: q.rows })
  }
  const log = dbs.find((d) => d.title === '2026')
  const lesson = log && (await api.getPage(log.rows.find((x) => x.title === 'Verb To Be').id))
  return { tree, blocks: JSON.parse(page.content), dbs, lessonText: lesson?.content ?? '', logRows: log?.rows.length }
})
if (r.tree.length !== 2) fail(`expected 2 pages in the sidebar, got ${r.tree.map((p) => p.title)}`)
if (r.logRows !== 2) fail(`class log has ${r.logRows} rows`)
if (!r.lessonText.includes('I am a teacher.') || r.lessonText.includes('Date:')) fail(`class page body wrong: ${r.lessonText.slice(0, 200)}`)
const types = r.blocks.map((b) => b.type).join(',')
if (types !== 'database,heading,paragraph,heading,database') fail(`unexpected blocks: ${types}`)
if (!r.blocks[2].content[0].text.includes('"2026" was a view of a database')) fail('linked view not explained')
const host = r.tree.find((p) => p.title === 'Test Student').id
const inline = r.dbs.filter((d) => d.title !== '2026')
if (inline.length !== 2 || !inline.every((d) => d.inline && d.pageId === host)) fail('databases are not inline in the page')

const month = r.dbs.find((d) => d.title === '4 Classes a Month')
const progress = month.props.find((p) => p.name === 'Progress')
if (progress?.type !== 'calculation') fail(`Progress is ${progress?.type}`)
const april = month.rows.find((x) => x.title === 'April / May')
if (april.computed[progress.id] !== 0.25) fail(`April progress ${april.computed[progress.id]}`)

const levels = r.dbs.find((d) => d.props.some((p) => p.name === 'Level'))
const level = levels.props.find((p) => p.name === 'Level')
if (level.options.map((o) => o.name).join(',') !== 'A1,A2,B1,B2,C1') fail(`level order ${level.options.map((o) => o.name)}`)
const status = levels.props.find((p) => p.name === 'Status')
if (status.type !== 'status') fail(`Status is ${status.type}`)
const name = (id) => status.options.find((o) => o.id === id)?.name
const got = levels.rows.map((x) => `${x.title}=${name(x.props[status.id])}`).join('; ')
if (!got.includes('Past Simple=Done') || !got.includes('Can=In progress') || status.options.length !== 3) fail(`status values: ${got}`)

await app.close()
console.log('notion import smoke test passed')
