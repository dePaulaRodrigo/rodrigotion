// Click-through of databases (phase 3) in the built app, on a throw-away data folder.
// Run with: npm run build && xvfb-run -a node scripts/smoke-db.mjs
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-dbsmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
const pdfDir = join(dataDir, 'pdfs')
mkdirSync(shots, { recursive: true })
mkdirSync(pdfDir, { recursive: true })

const app = await electron.launch({
  args: ['.', '--no-sandbox', '--disable-gpu'],
  env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir, RODRIGOTION_PDF_DIR: pdfDir }
})
const win = await app.firstWindow()
win.on('pageerror', (e) => console.error('page error:', e.message))
await win.setViewportSize({ width: 1400, height: 860 })
const shot = async (name) => {
  try {
    await win.screenshot({ path: join(shots, name) })
  } catch {
    /* screenshots are optional */
  }
}
const pop = win.locator('.popover').last()

// A full-page database from the sidebar.
await win.getByText('Your workspace is empty.').waitFor()
await win.locator('.section-add[title="New database"]').click()
await win.locator('.page-title').fill('Conversation Classes')
await win.locator('.db-bar').waitFor()

// Properties: Level (select), Done (checkbox), Progress (calculation).
const addProp = async (label) => {
  await win.locator('.db-add-prop').click()
  await pop.locator('.block-menu-item', { hasText: new RegExp(`^\\s*${label}\\s*$`) }).click()
}
await addProp('Select')
await addProp('Checkbox')
await addProp('Checkbox')
await addProp('Calculation')

// Rename "Select" to Level.
await win.locator('.db-th', { hasText: 'Select' }).click()
await pop.locator('input').fill('Level')
await pop.locator('input').press('Enter')

// Three rows.
for (const title of ['Food', 'Travel', 'Airport']) {
  await win.locator('.db-new-main').click()
  await win.locator('.page-title').waitFor()
  await win.locator('.row-props').waitFor()
  await win.locator('.page-title').fill(title)
  await win.locator('.crumb', { hasText: 'Conversation Classes' }).click()
  await win.locator('.db-table').waitFor()
}
await win.locator('.db-table td', { hasText: 'Airport' }).first().waitFor()

// Level A2 for Food (creating the option), B1 for Travel.
const cell = (row, col) =>
  win.locator('.db-table tbody tr', { hasText: row }).locator('td').nth(col)
const setChoice = async (row, name) => {
  await cell(row, 2).locator('.cell').click()
  await pop.locator('.choice-search').fill(name)
  await pop.locator('.choice-search').press('Enter')
  await win.locator('.db-table tbody tr', { hasText: row }).locator('.tag', { hasText: name }).waitFor()
}
await setChoice('Food', 'A2')
await setChoice('Travel', 'B1')
// Tick both boxes for Food, one for Travel: Progress 100% and 50%.
const tick = async (row, col) => {
  await cell(row, col).locator('input').check()
  await win.waitForTimeout(300) // the table reloads after each change
}
await tick('Food', 3)
await tick('Food', 4)
await tick('Travel', 3)
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.progress', { hasText: '100%' }).waitFor()
await win.locator('.db-table tbody tr', { hasText: 'Travel' }).locator('.progress', { hasText: '50%' }).waitFor()
await shot('db-1-table.png')

// Filter: Level is A2.
await win.locator('.db-tool[title="Filter"]').click()
await pop.getByText('Add a filter').click()
await pop.locator('select').first().selectOption({ label: 'Level' })
await pop.locator('select').nth(2).selectOption({ label: 'A2' })
await win.keyboard.press('Escape')
await win.waitForFunction(() => document.querySelectorAll('.db-table tbody tr').length === 1)
// Sort by title instead, after clearing the filter.
await win.locator('.db-tool[title="Filter"]').click()
await pop.locator('.line-remove').click()
await win.keyboard.press('Escape')
await win.locator('.db-th', { hasText: 'Name' }).click()
await pop.getByText('Sort ascending').click()
await win.waitForFunction(() => document.querySelector('.db-table tbody tr td:nth-child(2)')?.textContent?.includes('Airport'))

// Gallery view.
await win.locator('.db-tab-add').click()
await pop.locator('.block-menu-item', { hasText: 'Gallery' }).click()
await win.locator('.db-card', { hasText: 'Food' }).waitFor()
await shot('db-2-gallery.png')
await win.locator('.db-tab', { hasText: 'Table' }).click()

// A template with an inline database (the monthly checklist), then a row from it.
await win.locator('.db-new-more').click()
await pop.getByText('New template').click()
await win.locator('.template-banner').waitFor()
await win.locator('.page-title').fill('Lesson template')
await win.locator('.page-title').press('Enter')
await win.keyboard.type('/database inline')
await win.locator('.bn-suggestion-menu-item').first().waitFor()
await win.keyboard.press('Enter')
await win.locator('.db-inline-title').waitFor()
await win.locator('.db-inline-title').fill('Checklist')
await win.locator('.db-inline-title').press('Enter')
// Clicking into the inline database leaves no blue "selected block" tint on it.
await win.locator('.bn-block-content[data-content-type="database"]').first().click({ position: { x: 300, y: 12 } })
await win.waitForTimeout(200)
const tint = await win.evaluate(() => {
  const block = document.querySelector('.bn-block-content[data-content-type="database"]')
  const inner = block?.firstElementChild
  if (!inner) return 'missing'
  const after = getComputedStyle(inner, '::after')
  const selected = !!block.closest('.ProseMirror-selectednode') || block.classList.contains('ProseMirror-selectednode')
  return { selected, drawn: after.content !== 'none' && after.display !== 'none' }
})
if (tint === 'missing' || tint.drawn) throw new Error('database block shows the selected-block tint: ' + JSON.stringify(tint))
console.log('inline database clicked:', JSON.stringify(tint))
// Folding: new inline databases start open; the ▸ folds one to its title and row
// count, and it stays folded when the page is opened again.
await win.locator('.db-inline .db-table').first().waitFor()
await win.locator('.db-fold').first().click()
await win.locator('.db-folded').first().waitFor()
await shot('db-3b-folded.png')
await win.waitForTimeout(800) // the page saves
const foldedTitle = await win.locator('.page-title').first().inputValue().catch(() => '')
await win.keyboard.press('Alt+ArrowLeft')
await win.waitForFunction((t) => !document.title.startsWith(t), foldedTitle || 'Lesson template')
await win.keyboard.press('Alt+ArrowRight')
await win.locator('.db-folded').first().waitFor()
if (await win.locator('.db-inline .db-table').count()) throw new Error('folded database shows its table after reopening the page')
await win.locator('.db-folded-title').first().click()
await win.locator('.db-inline .db-table').first().waitFor()
console.log('inline database folds and unfolds: ok')
await shot('db-3-template.png')
await win.locator('.crumb', { hasText: 'Conversation Classes' }).click()
await win.locator('.db-new-more').click()
await pop.locator('.block-menu-item', { hasText: 'Lesson template' }).click()
await win.locator('.db-inline-title').waitFor()
const titleOfCopy = await win.locator('.db-inline-title').inputValue()
if (titleOfCopy !== 'Checklist') throw new Error('template database not copied: ' + titleOfCopy)
await win.locator('.page-title').fill('Restaurant')
await win.locator('.crumb', { hasText: 'Conversation Classes' }).click()
await win.locator('.db-table td', { hasText: 'Restaurant' }).first().waitFor()

// Batch PDFs: select two rows, export.
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.db-select input').check()
await win.locator('.db-table tbody tr', { hasText: 'Travel' }).locator('.db-select input').check()
await win.getByText('Export 2 PDFs').click()
await pop.getByText('Student PDFs').click()
await win.getByText(/2 PDFs saved/).waitFor({ timeout: 30000 })
const pdfs = readdirSync(pdfDir).sort()
console.log('batch pdfs:', pdfs.join(', '))
if (!pdfs.includes('Food.pdf') || !pdfs.includes('Travel.pdf')) throw new Error('batch export failed')

// Shift-click selects every row from the first click to the second, like a file manager.
await win.locator('.crumb', { hasText: 'Conversation Classes' }).click()
await win.locator('.db-table tbody tr:has(.db-select input)').first().waitFor()
const rowsWithBox = win.locator('.db-table').first().locator('tbody tr:has(.db-select input)')
const rowsTotal = await rowsWithBox.count()
await rowsWithBox.first().locator('.db-select input').click()
await rowsWithBox.last().locator('.db-select input').click({ modifiers: ['Shift'] })
await win.getByText(`Export ${rowsTotal} PDFs`).waitFor()
await rowsWithBox.nth(1).locator('.db-select input').click({ modifiers: ['Shift'] })
await win.getByText('Export 2 PDFs').waitFor()
console.log(`shift-click selected ${rowsTotal} rows, then 2`)
await rowsWithBox.first().locator('.db-select input').click()
await rowsWithBox.nth(1).locator('.db-select input').click()

// Move to…: put the database inside another page.
const shelfId = await win.evaluate(async () => (await window.rodrigotion.createPage(null, 'Shelf')).id)
await win.reload()
await win.locator('.tree-row', { hasText: 'Conversation Classes' }).first().click()
await win.locator('.db-table').first().waitFor()
await win.locator('.topbar-button[title="More"]').click()
await win.locator('.menu-item', { hasText: 'Move to…' }).click()
await win.locator('.panel-search').fill('shel')
await win.locator('.find-row', { hasText: 'Shelf' }).click()
await win.getByText('Moved to Shelf').waitFor()
const parentNow = await win.evaluate(async () => (await window.rodrigotion.listTree()).find((p) => p.title === 'Conversation Classes').parentId)
if (parentNow !== shelfId) throw new Error('Move to did not move the page')
await win.locator('.crumb', { hasText: 'Shelf' }).waitFor()

// Zoom: Ctrl + makes everything bigger, Ctrl 0 goes back; the size is shown in the top bar.
await win.keyboard.press('Control+Equal')
await win.locator('.zoom-pill', { hasText: '110%' }).waitFor()
await win.keyboard.press('Control+Equal')
await win.locator('.zoom-pill', { hasText: '125%' }).waitFor()
const ratio = await win.evaluate(() => window.devicePixelRatio)
if (Math.abs(ratio - 1.25) > 0.01) throw new Error(`zoom not applied: ${ratio}`)
await win.keyboard.press('Control+0')
await win.locator('.zoom-pill').waitFor({ state: 'detached' })
console.log('zoom: 110%, 125%, back to 100%')

// ⋯ → Turn into inline database: the database moves into Shelf's page body.
await win.locator('.db-tool[title="More"]').first().click()
await win.locator('.menu-item', { hasText: 'Turn into inline database' }).click()
await win.locator('.page-title').filter({ hasText: '' }).first().waitFor()
await win.locator('.db-inline-title').waitFor()
const turned = await win.evaluate(async (shelf) => {
  const api = window.rodrigotion
  const tree = await api.listTree()
  const dbs = await api.listDatabases()
  return { inline: dbs.find((d) => d.title === 'Conversation Classes')?.inline, pageGone: !tree.some((p) => p.title === 'Conversation Classes'), shelfBody: (await api.getPage(shelf)).content }
}, shelfId)
if (!turned.inline || !turned.pageGone || !turned.shelfBody.includes('"database"')) throw new Error('turn into inline failed: ' + JSON.stringify(turned))
// …and back into a page inside Shelf, still shown in Shelf's body.
await win.locator('.db-tool[title="More"]').first().click()
await win.locator('.menu-item', { hasText: 'Turn into page' }).click()
await win.locator('.tree-row', { hasText: 'Conversation Classes' }).first().waitFor()
console.log('turn into inline and back into a page: ok')

// The drag handle's dots, close up.
await win.locator('.bn-block-outer').first().hover().catch(() => {})
const handle = win.locator('.bn-side-menu [draggable="true"]').first()
if (await handle.isVisible().catch(() => false)) {
  const b = await handle.boundingBox()
  await win.screenshot({ path: join(shots, 'db-6-handle.png'), clip: { x: b.x - 30, y: b.y - 6, width: b.width + 36, height: b.height + 12 } }).catch(() => {})
}

// Dark mode look.
await win.keyboard.press('Control+,')
await win.locator('.choice', { hasText: 'Dark' }).click()
await win.keyboard.press('Escape')
await win.locator('.crumb', { hasText: 'Conversation Classes' }).click().catch(() => {})
await win.locator('.db-table').waitFor()
await shot('db-4-dark.png')

// Back and forward, as in a browser.
{
  const titleNow = () => win.evaluate(() => document.title)
  await win.locator('.tree-title', { hasText: 'Conversation Classes' }).click()
  await win.waitForFunction(() => document.title.startsWith('Conversation Classes'))
  await win.locator('.tree-title', { hasText: 'Shelf' }).click()
  await win.waitForFunction(() => document.title.startsWith('Shelf'))
  const here = await titleNow()
  await win.locator('.nav-buttons button[aria-label="Back"]').click()
  await win.waitForFunction((t) => document.title !== t, here)
  const before = await titleNow()
  if (!before.startsWith('Conversation Classes')) throw new Error('back went to ' + before)
  if (await win.locator('.nav-buttons button[aria-label="Forward"]').isDisabled()) throw new Error('forward not enabled after going back')
  await win.keyboard.press('Alt+ArrowRight')
  await win.waitForFunction((t) => document.title === t, here)
  await win.keyboard.press('Control+[')
  await win.waitForFunction((t) => document.title === t, before)
  console.log(`back and forward: "${here}" ⇄ "${before}" ok`)
}
await app.close()
console.log('database smoke test passed; screenshots in', shots)
