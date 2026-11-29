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
if (anaTypes !== "database,heading,pageLink,heading,database,paragraph" && anaTypes !== "database,heading,pageLink,heading,database") fail(`HTML: Ana blocks ${anaTypes} ${JSON.stringify(h.dbs.map((d) => [d.title, d.inline, d.parentId === h.ana.id]))} ${JSON.stringify(h.tree.filter((p) => p.title === "2026"))}`)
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

// ---- a Markdown & CSV workspace export where the students are rows of a table --------
// (his 2.2 GB export of 29 Nov): Notion (a database) → Work → Students → "Active
// Students" (rows) → Ana → her own lesson tables, each written as its link followed by
// the view's "sort:" lines, plus each table's own page holding just that link.
const md = join(mkdtempSync(join(tmpdir(), 'rodrigotion-notionmd-')), 'Export-65f0b1cf-980e-4765-b2db-2e9fff7b3064')
const put = (rel, text) => {
  mkdirSync(join(md, rel, '..'), { recursive: true })
  writeFileSync(join(md, rel), text)
}
const N = 'Notion 39e29c626442805bbd4cd975eae70d8e'
const W = 'Work 3f029c62644280b2ba23e98743fa5e1b'
const S = 'Students 02888387328040429a12b1c88da53533'
const AS = 'Active Students 10206e9269884ae4b02c40f17ddd5d11'
const AN = 'Ana Borgo a94b0eba7bb4499c9abe0ae35fd90a82'
const L21 = '2021 Lessons b1bbabb401f74c42bc15aeb105ceb2fd'
const M26 = '4 Classes a Month 2026 7afea3fff2e349f0b87359f1df8361a7'
const enc = (x) => x.split('/').map(encodeURIComponent).join('/')
put(`${N}.md`, `# Notion\n\n[Notion](${enc(N)}_all.csv)\n\nsort: \nName: ascending`)
put(`${N}_all.csv`, '\uFEFFName\nWork\n')
put(`Notion/${W}.md`, `# Work\n\n[Students](Work/${enc(S)}.md)`)
put(`Notion/Work/${S}.md`, `# Students\n\n[Active Students](Students/${enc(AS)}_all.csv)\n\nsort: \nNames: ascending`)
put(`Notion/Work/Students/${AS}_all.csv`, '\uFEFFNames\nAna Borgo\n')
put(
  `Notion/Work/Students/Active Students/${AN}.md`,
  `# Ana Borgo\n\n[4 Classes a Month 2026](${enc('Ana Borgo/' + M26)}_all.csv)\n\n## Classes & Content\n\n[2021 Lessons](${enc('Ana Borgo/' + L21)}_all.csv)\n\nsort: \nDate: ascending\n\nShe works in logistics. See [Conditionals](${enc('Ana Borgo/2021 Lessons/Conditionals 4b87f7d3be574eb3b28d105e54283fa7')}.md) for homework.`
)
put(`Notion/Work/Students/Active Students/Ana Borgo/${L21}.md`, `# 2021 Lessons\n\n[2021 Lessons](${enc(L21)}_all.csv)\n\nsort: \nDate: ascending`)
put(`Notion/Work/Students/Active Students/Ana Borgo/${L21}_all.csv`, '\uFEFFClass,Date\nConditionals,"July 19, 2021"\nHoneybees,"July 26, 2021"\n')
put(`Notion/Work/Students/Active Students/Ana Borgo/2021 Lessons/Conditionals 4b87f7d3be574eb3b28d105e54283fa7.md`, '# Conditionals\n\nDate: July 19, 2021\n\nIf I were you, I would study.')
put(`Notion/Work/Students/Active Students/Ana Borgo/${M26}_all.csv`, '\uFEFFProperty,1/4,2/4\nJunho,Yes,Yes\nJulho,Yes,No\n')
// A title Notion cut off mid-bracket ("…(Ana Borgo,  <id>"), linked from a sentence.
const MD = 'Moving Day — Phrasal Verbs Text (Ana Borgo,  40f29c6264428105b0e6c2646a0cd94b'
put(`Notion/Work/${MD}.md`, '# Moving Day — Phrasal Verbs Text (Ana Borgo, B1)\n\nShe moved house.')
put(`Notion/${W}.md`, `# Work\n\n[Students](Work/${enc(S)}.md)\n\nToday: [Moving Day — Phrasal Verbs Text (Ana Borgo, B1)](Work/${enc(MD)}.md) for Ana.`)
// An unnamed database next to another "Untitled": its rows' folder is "Untitled 3f82-208d".
put('Notion/Untitled Database 3f829c6264428030835ed012dc81208d_all.csv', '\uFEFFName\nShelf item\n')
put('Notion/Untitled 3f82-208d/Shelf item 4a1b29c6264428030835ed012dc81200.md', '# Shelf item\n\nOn the shelf.')
put('Notion/Untitled 3f529c6264428034ac15d48fd9dfa59b.md', '# Untitled\n\nAnother untitled page.')

const app3 = await electron.launch({
  args: ['.', '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, RODRIGOTION_DATA_DIR: mkdtempSync(join(tmpdir(), 'rodrigotion-notionmd-data-')), RODRIGOTION_IMPORT_FOLDER: md }
})
const win3 = await app3.firstWindow()
win3.on('pageerror', (e) => console.error('page error:', e.message))
await win3.getByText('Your workspace is empty.').waitFor()
await win3.locator('.sidebar-action', { hasText: 'Import' }).click()
await win3.locator('.menu-item', { hasText: 'A folder…' }).click()
await win3.locator('.toast', { hasText: /^Imported/ }).waitFor({ timeout: 60_000 })
const m = await win3.evaluate(async () => {
  const api = window.rodrigotion
  const tree = await api.listTree()
  const dbs = await api.listDatabases()
  const byTitle = (t) => dbs.find((d) => d.title === t)
  const active = byTitle('Active Students')
  const rows = (await api.queryDatabase(active.id, null)).rows
  const ana = await api.getPage(rows.find((r) => r.title === 'Ana Borgo').id)
  const lessons = byTitle('2021 Lessons')
  const lessonRows = (await api.queryDatabase(lessons.id, null)).rows
  const conditionals = await api.getPage(lessonRows.find((r) => r.title === 'Conditionals').id)
  return {
    top: tree.filter((p) => !p.parentId).map((p) => p.title),
    anaBlocks: JSON.parse(ana.content ?? '[]'),
    anaId: ana.id,
    lessons: { inline: lessons.inline, pageId: lessons.pageId, rows: lessonRows.map((r) => r.title).sort() },
    months: byTitle('4 Classes a Month 2026') && { inline: byTitle('4 Classes a Month 2026').inline, pageId: byTitle('4 Classes a Month 2026').pageId },
    conditionals: conditionals.content ?? '',
    loose: tree.filter((p) => ['2021 Lessons', '4 Classes a Month 2026'].includes(p.title) && !p.databaseId).length,
    conditionalsId: lessonRows.find((r) => r.title === 'Conditionals').id,
    work: await (async () => {
      const notionDb = byTitle('Notion')
      const row = (await api.queryDatabase(notionDb.id, null)).rows.find((r) => r.title === 'Work')
      return (await api.getPage(row.id)).content ?? ''
    })(),
    movingId: tree.find((p) => p.title.startsWith('Moving Day'))?.id,
    coded: tree.filter((p) => / [0-9a-f]{4}-[0-9a-f]{4}$/.test(p.title)).map((p) => p.title),
    shelf: await (async () => {
      for (const d of dbs) {
        const rows = (await api.queryDatabase(d.id, null)).rows
        if (rows.some((r) => r.title === 'Shelf item')) return d.title || '(untitled)'
      }
      return null
    })()
  }
})
if (!m.movingId || !m.work.includes(`#page/${m.movingId}`)) fail(`Markdown: link to a page whose name Notion cut off mid-bracket: ${m.work.slice(0, 600)}`)
if (m.coded.length) fail(`Markdown: Notion's folder codes in page titles: ${m.coded}`)
if (!m.shelf) fail('Markdown: the "Untitled 3f82-208d" folder did not become the rows of its Untitled database')
// A link inside text to another imported page opens that page.
const inText = JSON.stringify(m.anaBlocks)
if (!inText.includes(`#page/${m.conditionalsId}`)) fail(`Markdown: the link to Conditionals inside text was not pointed at the page: ${inText.slice(-400)}`)
await win3.evaluate((id) => window.open(new URL('#page/' + id, location.href).href, '_blank'), m.conditionalsId)
await win3.waitForFunction(() => document.title.startsWith('Conditionals'))
await app3.close()
const anaKinds = m.anaBlocks.map((b) => b.type).join(',')
if (m.top.join() !== 'Notion import') fail(`Markdown: top-level pages ${m.top}`)
if (anaKinds !== 'database,heading,database,paragraph') fail(`Markdown: Ana's blocks ${anaKinds}`)
if (JSON.stringify(m.anaBlocks).includes('sort:')) fail("Markdown: the view's sort settings came in as text")
if (!m.lessons.inline || m.lessons.pageId !== m.anaId) fail(`Markdown: 2021 Lessons is not a table inside Ana: ${JSON.stringify(m.lessons)}`)
if (m.lessons.rows.join() !== 'Conditionals,Honeybees') fail(`Markdown: lessons ${m.lessons.rows}`)
if (!m.months?.inline || m.months.pageId !== m.anaId) fail('Markdown: 4 Classes a Month 2026 is not inside Ana')
if (!m.conditionals.includes('If I were you')) fail("Markdown: the lesson's page text is missing")
if (m.loose) fail('Markdown: a table also came in as a loose page')
console.log('markdown export with students as rows: ok')
console.log('notion import smoke test passed')
