// Whole-workspace export and restore, through the workspace menu: export,
// change things, restore the export, the app restarts with it.
// Run with: npm run build && xvfb-run -a node scripts/smoke-export.mjs
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-exportsmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })
const zip = join(mkdtempSync(join(tmpdir(), 'rodrigotion-exportzip-')), 'Rubicon backup.zip')
const fail = (msg) => {
  throw new Error(msg)
}

async function launch() {
  const app = await electron.launch({
    args: ['.', '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir, RODRIGOTION_EXPORT_FILE: zip, RODRIGOTION_RESTORE_FILE: zip, RODRIGOTION_NO_RELAUNCH: '1' }
  })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => console.error('page error:', e.message))
  await win.setViewportSize({ width: 1300, height: 850 })
  return { app, win }
}
const menu = async (win, label) => {
  await win.locator('.workspace-switcher').click()
  await win.getByRole('menuitem', { name: label }).or(win.locator('.menu-item', { hasText: label })).first().click()
}

let { app, win } = await launch()
await win.getByText('Your workspace is empty.').waitFor()
await win.keyboard.press('Control+n')
await win.locator('.page-title').fill('Before the export')
await win.locator('.page-title').press('Enter')
await win.keyboard.type('Keep me.')
await win.waitForTimeout(800)

await menu(win, 'Export the whole workspace…')
await win.locator('.toast', { hasText: 'Workspace exported' }).waitFor({ timeout: 30000 })
await win.screenshot({ path: join(shots, 'export-1-done.png') })
if (!existsSync(zip) || statSync(zip).size < 1000) fail('no export file')
console.log('exported:', statSync(zip).size, 'bytes')

// Something that the restore should undo.
await win.keyboard.press('Control+n')
await win.locator('.page-title').fill('After the export')
await win.locator('.page-title').press('Enter')
await win.waitForTimeout(800)

const closed = app.waitForEvent('close')
await menu(win, 'Restore from an export…')
await closed
console.log('app closed for the restore')

;({ app, win } = await launch())
await win.locator('.sidebar').getByText('Before the export').waitFor()
if (await win.locator('.sidebar').getByText('After the export').count()) fail('restore did not replace the workspace')
const kept = readdirSync(join(dataDir, 'backups', 'before-restore'))
if (kept.length !== 1 || !existsSync(join(dataDir, 'backups', 'before-restore', kept[0], 'workspace.db'))) fail('previous workspace not kept')
await win.screenshot({ path: join(shots, 'export-2-restored.png') })

// Several pages at once: click one, Shift-click another, Delete, then Undo.
for (const t of ['Pick A', 'Pick B', 'Pick C']) {
  await win.keyboard.press('Control+n')
  await win.locator('.page-title').fill(t)
  await win.locator('.sidebar .tree-title', { hasText: t }).waitFor()
}
await win.locator('.sidebar .tree-title', { hasText: 'Pick A' }).click()
await win.locator('.sidebar .tree-title', { hasText: 'Pick C' }).click({ modifiers: ['Shift'] })
await win.locator('.sidebar-selection', { hasText: '3 selected' }).waitFor()
await win.screenshot({ path: join(shots, 'export-3-selected.png') })
await win.keyboard.press('Delete')
await win.locator('.toast', { hasText: 'Moved 3 pages to the trash' }).waitFor()
for (const t of ['Pick A', 'Pick B', 'Pick C']) if (await win.locator('.sidebar .tree-title', { hasText: t }).count()) fail(t + ' still in the sidebar')
await win.locator('.toast-action', { hasText: 'Undo' }).click()
for (const t of ['Pick A', 'Pick B', 'Pick C']) await win.locator('.sidebar .tree-title', { hasText: t }).waitFor()
// Ctrl-click picks one at a time (with the open page).
await win.locator('.sidebar .tree-title', { hasText: 'Pick A' }).click()
await win.locator('.sidebar .tree-title', { hasText: 'Pick C' }).click({ modifiers: ['Control'] })
await win.locator('.sidebar-selection', { hasText: '2 selected' }).waitFor()
await win.keyboard.press('Escape')
await win.locator('.sidebar-selection').waitFor({ state: 'detached' })
console.log('select several, trash, undo: ok')

// Word counter: "Keep me." is two words; typing adds to it; a selection shows "x of y".
await win.locator('.sidebar .tree-title', { hasText: 'Before the export' }).click()
await win.locator('.word-count', { hasText: /^2 words$/ }).waitFor()
await win.locator('.bn-inline-content').first().click()
await win.keyboard.press('End')
await win.keyboard.type(' Three more words.')
await win.locator('.word-count', { hasText: /^5 words$/ }).waitFor()
await win.keyboard.press('Shift+Home')
await win.locator('.word-count', { hasText: /^5 of 5 words$/ }).waitFor()
await win.screenshot({ path: join(shots, 'export-4-words.png') })
console.log('word counter: ok')

// Page outline: with 3+ headings, lines at the right; the list opens on hover and
// a click scrolls to that heading.
await win.evaluate(async () => {
  const api = window.rodrigotion
  const p = await api.createPage(null, 'Long page')
  const t = (x) => [{ type: 'text', text: x, styles: {} }]
  const blocks = []
  for (const h of ['First part', 'Second part', 'Third part']) {
    blocks.push({ id: h, type: 'heading', props: { level: 2 }, content: t(h), children: [] })
    for (let i = 0; i < 25; i++) blocks.push({ id: h + i, type: 'paragraph', content: t('Line ' + i), children: [] })
  }
  await api.savePageContent(p.id, JSON.stringify(blocks))
})
await win.reload()
await win.locator('.sidebar .tree-title', { hasText: 'Long page' }).click()
await win.locator('.page-outline-line').nth(2).waitFor()
await win.locator('.page-outline-lines').hover()
await win.locator('.page-outline-item', { hasText: 'Third part' }).click()
await win.waitForFunction(() => document.querySelector('.page-scroll').scrollTop > 400)
await win.locator('.page-outline-item.active', { hasText: 'Third part' }).waitFor()
console.log('page outline: ok')

// Empty trash: everything in it goes for good, after one confirmation.
await win.locator('.sidebar .tree-title', { hasText: 'Pick A' }).click()
await win.locator('.sidebar .tree-title', { hasText: 'Pick C' }).click({ modifiers: ['Shift'] })
await win.keyboard.press('Delete')
await win.locator('.toast', { hasText: 'Moved 3 pages to the trash' }).waitFor()
await win.locator('.sidebar-action', { hasText: 'Trash' }).click()
await win.locator('.trash-row').first().waitFor()
await win.locator('.trash-footer button', { hasText: 'Empty trash' }).click()
await win.locator('.trash-empty-confirm', { hasText: 'Delete all 3 pages forever?' }).waitFor()
await win.screenshot({ path: join(shots, 'export-5-empty-trash.png') })
await win.locator('.trash-empty-confirm button', { hasText: 'Empty trash' }).click()
await win.getByText('The trash is empty').waitFor()
const left = await win.evaluate(async () => (await window.rodrigotion.listTrash()).length)
if (left !== 0) fail('trash not empty: ' + left)
console.log('empty trash: ok')
await app.close()
console.log('export smoke test passed; screenshots in', shots)
