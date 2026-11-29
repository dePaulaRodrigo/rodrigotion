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
await win.locator('.menu-item', { hasText: 'Files…' }).click()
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

// ---- the same student from Notion's HTML export (an unzipped folder) ----------------
// Databases are boxes linking to their CSV; a full-page database also gets a page of
// its own; an unnamed database's CSV is "Untitled Database" but its folder "Untitled";
// two classes share a title; the icon is a photo; a page links to another.
const { mkdirSync } = await import('node:fs')
// Named the way Notion names an unzipped export.
const folder = join(dataDir, 'Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50')
const page = (title, body, header = '') =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0} /* Notion's styles */</style></head><body><article class="page sans"><header>${header}<h1 class="page-title">${title}</h1><table class="properties"><tbody></tbody></table></header><div class="page-body">${body}</div></article></body></html>`
const dated = (title, iso, body) =>
  page(title, body, '').replace('<tbody></tbody>', `<tbody><tr class="property-row property-row-date"><th>Date</th><td><time datetime="${iso}">${new Date(iso + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</time></td></tr></tbody>`)
const files = {
  'Ana Aluna 11111111111111111111111111111111.html': page(
    'Ana Aluna',
    '<div class="collection-content"><h4 class="collection-title">4 Classes a Month</h4><a href="Ana%20Aluna/4%20Classes%20a%20Month%2022222222222222222222222222222222_all.csv"><code>…</code></a><br/></div>' +
      '<h2>Classes &amp; Content</h2><figure class="link-to-page"><a href="Ana%20Aluna/2026%2033333333333333333333333333333333.html">2026</a></figure>' +
      '<h2>Progress</h2><div class="collection-content"><h4 class="collection-title"></h4><a href="Ana%20Aluna/Untitled%20Database%2044444444444444444444444444444444_all.csv"><code>…</code></a><br/></div>',
    '<div class="page-header-icon undefined"><img class="icon" src="attachments/aaaa/ana.png"/></div>'
  ),
  'Ana Aluna/4 Classes a Month 22222222222222222222222222222222_all.csv': `${bom}Property,1/4,2/4\nMarch,Yes,No\n`,
  'Ana Aluna/2026 33333333333333333333333333333333.html': page('2026', '<a href="2026%2033333333333333333333333333333333_all.csv"><code>2026_all.csv</code></a><br/><div style="font-size:0.7em"><b>Metadata: Filters &amp; Sorts</b></div>'),
  'Ana Aluna/2026 33333333333333333333333333333333_all.csv': `${bom}Class,Date\nPhrasal Verbs,"May 1, 2026"\nPhrasal Verbs,"November 6, 2026"\nNumbers,"January 29, 2026"\n`,
  'Ana Aluna/2026/Phrasal Verbs 55555555555555555555555555555555.html': dated('Phrasal Verbs', '2026-11-06', '<p>Second class: what is she starting to do?</p>'),
  'Ana Aluna/2026/Phrasal Verbs 66666666666666666666666666666666.html': dated('Phrasal Verbs', '2026-05-01', '<p>First class: is your house close?</p>'),
  'Ana Aluna/2026/Numbers 77777777777777777777777777777777.html': dated('Numbers', '2026-01-29', '<p>One, two, three.</p><figure class="image"><a href="../../attachments/bbbb/image.png"><img src="../../attachments/bbbb/image.png"/></a></figure>'),
  'Ana Aluna/Untitled Database 44444444444444444444444444444444_all.csv': `${bom}Content,Level,Status\nPast Simple,A2,Done\n`,
  'Ana Aluna/Untitled/Past Simple 88888888888888888888888888888888.html': page('Past Simple', '<p>Regular and irregular verbs.</p>')
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEJMDEgAUwBAHsTAgN/0qkGAAAAAElFTkSuQmCC', 'base64')
for (const [path, text] of Object.entries(files)) {
  mkdirSync(join(folder, path, '..'), { recursive: true })
  writeFileSync(join(folder, path), text)
}
for (const dir of ['attachments/aaaa', 'attachments/bbbb']) mkdirSync(join(folder, dir), { recursive: true })
writeFileSync(join(folder, 'attachments/aaaa/ana.png'), png)
writeFileSync(join(folder, 'attachments/bbbb/image.png'), png)

const app2 = await electron.launch({
  args: ['.', '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, RODRIGOTION_DATA_DIR: mkdtempSync(join(tmpdir(), 'rodrigotion-notionhtml-')), RODRIGOTION_IMPORT_FOLDER: folder }
})
const win2 = await app2.firstWindow()
win2.on('pageerror', (e) => console.error('page error:', e.message))
await win2.getByText('Your workspace is empty.').waitFor()
await win2.locator('.sidebar-action', { hasText: 'Import' }).click()
await win2.locator('.menu-item', { hasText: 'A folder…' }).click()
await win2.locator('.toast', { hasText: /^Imported/ }).waitFor({ timeout: 60_000 })
const h = await win2.evaluate(async () => {
  const api = window.rodrigotion
  const tree = await api.listTree()
  const ana = tree.find((p) => p.title === 'Ana Aluna')
  const anaPage = await api.getPage(ana.id)
  const dbs = []
  for (const d of await api.listDatabases()) {
    const q = await api.queryDatabase(d.id, null)
    const rows = []
    for (const row of q.rows) {
      const p = await api.getPage(row.id)
      rows.push({ title: row.title, props: row.props, text: p.content ?? '' })
    }
    dbs.push({ title: d.title, inline: d.inline, pageId: d.pageId, parentId: tree.find((p) => p.id === d.pageId)?.parentId ?? null, props: q.database.properties, rows })
  }
  return { tree: tree.map((p) => ({ id: p.id, title: p.title, parentId: p.parentId, databaseId: p.databaseId })), ana: { id: ana.id, icon: anaPage.icon, blocks: JSON.parse(anaPage.content) }, dbs }
})
// The whole folder lands in one "Notion import" page.
const top = h.tree.filter((p) => !p.parentId && !p.databaseId)
if (top.map((p) => p.title).join() !== 'Notion import') fail(`HTML: top-level pages ${top.map((p) => p.title)}`)
if (h.tree.find((p) => p.id === h.ana.id).parentId !== top[0].id) fail('HTML: Ana is not inside "Notion import"')
if (!h.ana.icon?.startsWith('rodrigotion-file://')) fail(`HTML: icon ${h.ana.icon}`)
const anaTypes = h.ana.blocks.map((b) => b.type).join(',')
if (anaTypes !== 'database,heading,pageLink,heading,database,paragraph' && anaTypes !== 'database,heading,pageLink,heading,database') fail(`HTML: Ana's blocks ${anaTypes}`)
const log2 = h.dbs.find((d) => d.title === '2026')
if (!log2 || log2.inline || log2.parentId !== h.ana.id) fail('HTML: 2026 is not a full-page database under Ana')
if (h.ana.blocks.find((b) => b.type === 'pageLink').props.pageId !== log2.pageId) fail('HTML: the page link does not open 2026')
if (h.tree.some((p) => p.title === '2026' && !p.databaseId && h.tree.filter((q) => q.title === '2026').length > 1)) fail('HTML: 2026 came in twice')
const dateId = log2.props.find((p) => p.type === 'date').id
const pv = log2.rows.filter((x) => x.title === 'Phrasal Verbs').map((x) => `${x.props[dateId]}:${x.text.includes('First class') ? 'first' : x.text.includes('Second class') ? 'second' : '?'}`)
if (pv.sort().join() !== '2026-05-01:first,2026-11-06:second') fail(`HTML: same-named classes ${pv}`)
if (!log2.rows.find((x) => x.title === 'Numbers').text.includes('rodrigotion-file://')) fail('HTML: class picture missing')
const grammar = h.dbs.find((d) => d.props.some((p) => p.name === 'Level'))
if (!grammar.inline || !['', 'Untitled database'].includes(grammar.title) || grammar.pageId !== h.ana.id) fail(`HTML: grammar database ${JSON.stringify({ inline: grammar.inline, title: grammar.title })}`)
if (!grammar.rows[0].text.includes('Regular and irregular')) fail('HTML: the Untitled folder page was not matched to its row')
if (!h.dbs.find((d) => d.title === '4 Classes a Month')?.inline) fail('HTML: 4 Classes a Month is not inline')
await app2.close()
console.log('notion import smoke test passed')
