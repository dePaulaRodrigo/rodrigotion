// Page icons as pictures, page covers (add, reposition, remove) and the usage
// dashboard (Settings → Usage). Run with: npm run build && xvfb-run -a node scripts/smoke-pictures.mjs
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-picturesmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })
const fixture = (n) => fileURLToPath(new URL(`./fixtures/${n}.png`, import.meta.url))

const app = await electron.launch({ args: ['.', '--no-sandbox', '--disable-gpu'], env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir } })
const win = await app.firstWindow()
win.on('pageerror', (e) => console.error('page error:', e.message))
await win.setViewportSize({ width: 1300, height: 850 })
await win.getByText('Your workspace is empty.').waitFor()

// A page to decorate.
await win.keyboard.press('Control+n')
await win.locator('.page-title').fill('Lesson with pictures')
await win.locator('.page-title').press('Enter')
await win.keyboard.type('Some text under the title.')
await win.waitForTimeout(600)

// Picture icon: Add icon → Upload a picture.
await win.locator('.page-header').hover()
await win.locator('.page-header-controls .ghost-button', { hasText: 'Add icon' }).click()
{
  const chooser = win.waitForEvent('filechooser')
  await win.locator('.icon-picker .link-button', { hasText: 'Upload a picture' }).click()
  await (await chooser).setFiles(fixture('small'))
}
await win.locator('.page-icon.picture img.image-icon').waitFor()
await win.waitForFunction(() => {
  const img = document.querySelector('.page-icon.picture img')
  return img && img.complete && img.naturalWidth === 600
})
// …also in the sidebar and the breadcrumbs.
await win.locator('.sidebar .tree-row img.image-icon').waitFor()
await win.locator('.breadcrumbs img.image-icon').waitFor()

// Cover: Add cover.
await win.locator('.page-header').hover()
{
  const chooser = win.waitForEvent('filechooser')
  await win.locator('.page-header-controls .ghost-button', { hasText: 'Add cover' }).click()
  await (await chooser).setFiles(fixture('tall'))
}
await win.waitForFunction(() => {
  const img = document.querySelector('.page-cover img')
  return img && img.complete && img.naturalWidth === 500
})
// The icon sits over the cover's lower edge.
{
  const cover = await win.locator('.page-cover').boundingBox()
  const icon = await win.locator('.page-icon.picture').boundingBox()
  if (!(icon.y < cover.y + cover.height && icon.y + icon.height > cover.y + cover.height)) throw new Error('icon not over the cover edge')
}
await win.screenshot({ path: join(shots, 'pictures-1-cover.png') })

// Reposition: drag the picture down (shows more of its top) and save.
await win.locator('.page-cover').hover()
await win.locator('.cover-controls button', { hasText: 'Reposition' }).click()
{
  const c = await win.locator('.page-cover').boundingBox()
  await win.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await win.mouse.down()
  await win.mouse.move(c.x + c.width / 2, c.y + c.height / 2 + 120, { steps: 6 })
  await win.mouse.up()
}
await win.locator('.cover-controls button', { hasText: 'Save position' }).click()
const pageId = await win.locator('.page-area').getAttribute('data-page-id')
await win.waitForFunction(async (id) => (await window.rodrigotion.getPage(id)).coverY < 50, pageId)
const saved = await win.evaluate((id) => window.rodrigotion.getPage(id), pageId)
if (!saved.icon.startsWith('rodrigotion-file://') || !saved.cover.startsWith('rodrigotion-file://')) throw new Error('icon/cover not stored as files: ' + JSON.stringify([saved.icon, saved.cover]))

// Survives a reload.
await win.reload()
await win.locator('.tree-title', { hasText: 'Lesson with pictures' }).click()
await win.locator('.page-cover img').waitFor()
{
  const pos = await win.locator('.page-cover img').evaluate((i) => i.style.objectPosition)
  if (Math.abs(parseFloat(pos.split(' ')[1]) - saved.coverY) > 0.01) throw new Error('cover position not shown: ' + pos)
}

// Remove the cover; the icon stays.
await win.locator('.page-cover').hover()
await win.locator('.cover-controls button', { hasText: 'Remove' }).click()
await win.locator('.page-cover').waitFor({ state: 'detached' })
await win.locator('.page-icon.picture').waitFor()

// Another page, opened twice, so the dashboard has something to rank.
await win.keyboard.press('Control+n')
await win.locator('.page-title').fill('Second page')
// Wait until the title is saved (it shows in the sidebar) before leaving.
await win.locator('.tree-title', { hasText: 'Second page' }).waitFor({ timeout: 15000 })
await win.waitForTimeout(500)
await win.locator('.tree-title', { hasText: 'Lesson with pictures' }).click()
await win.waitForTimeout(1500)
await win.locator('.tree-title', { hasText: 'Second page' }).click()
await win.waitForTimeout(300)

// Time on a page (the test window never has focus, so none is measured here).
await win.evaluate((id) => window.rodrigotion.logEvent('page_time', id, { ms: 25 * 60000 }), pageId)

// Usage dashboard from Settings.
await win.keyboard.press('Control+,')
await win.locator('.settings-panel').waitFor()
await win.locator('.settings-panel button', { hasText: 'Open usage dashboard' }).click()
await win.locator('.usage-panel').waitFor()
await win.locator('.usage-tile').first().waitFor()
const tiles = await win.locator('.usage-tile').evaluateAll((l) => l.map((t) => t.querySelector('.usage-tile-label').textContent + '=' + t.querySelector('.usage-tile-value').textContent))
if (!tiles.some((t) => t.startsWith('Pages opened=') && Number(t.split('=')[1]) >= 2)) throw new Error('dashboard tiles: ' + tiles.join(', '))
await win.locator('.usage-table .usage-page', { hasText: 'Lesson with pictures' }).waitFor()
const tall = await win.locator('.bars .bar').evaluateAll((l) => l.filter((b) => b.getBoundingClientRect().height > 20).length)
if (tall < 2) throw new Error('expected a bar per chart for 25 min, got ' + tall)
const first = await win.locator('.usage-section').last().locator('.usage-table tbody tr').first().textContent()
if (!first.includes('Lesson with pictures') || !first.includes('25 min')) throw new Error('top page row: ' + first)
await win.screenshot({ path: join(shots, 'pictures-2-dashboard.png') })
for (const label of ['7 days', '1 year', 'Everything']) {
  await win.locator('.usage-period', { hasText: label }).click()
  await win.waitForTimeout(200)
}
await win.screenshot({ path: join(shots, 'pictures-3-dashboard-all.png') })
// A page in the list opens it.
await win.locator('.usage-table .usage-page', { hasText: 'Lesson with pictures' }).click()
await win.locator('.usage-panel').waitFor({ state: 'detached' })
await win.locator('.page-title').evaluate((t) => t.value).then((v) => {
  if (v !== 'Lesson with pictures') throw new Error('dashboard link opened ' + v)
})

// Dark theme look.
await win.evaluate(() => window.rodrigotion.setAppearance({ theme: 'dark' }))
await win.reload()
await win.locator('.tree-title', { hasText: 'Lesson with pictures' }).waitFor()
await win.keyboard.press('Control+,')
await win.locator('.settings-panel button', { hasText: 'Open usage dashboard' }).click()
await win.locator('.usage-tile').first().waitFor()
await win.screenshot({ path: join(shots, 'pictures-4-dashboard-dark.png') })

await app.close()
console.log(`pictures smoke test passed; screenshots in ${shots}`)
