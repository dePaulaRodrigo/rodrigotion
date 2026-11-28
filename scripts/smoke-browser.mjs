// Rodrigotion in a browser tab: starts the built app, turns browser access on,
// opens it in Chrome and checks that pages, images, importing, presentation
// mode and changes in both directions work, and that a browser without the
// pass gets nothing. Run with: npm run build && xvfb-run -a node scripts/smoke-browser.mjs
import { _electron as electron, chromium } from 'playwright-core'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p))
if (!CHROME) {
  console.log('browser smoke test skipped: no Chrome found (set CHROME_PATH)')
  process.exit(0)
}

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-browsersmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })
const importFile = join(dataDir, 'Imported lesson.md')
writeFileSync(importFile, '# Imported lesson\n\nThis came in through the browser.\n')

// APP_EXECUTABLE: test an installed/packaged app instead of the build in out/.
const app = await electron.launch(
  process.env.APP_EXECUTABLE
    ? { executablePath: process.env.APP_EXECUTABLE, args: ['--no-sandbox', '--disable-gpu'], env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir } }
    : { args: ['.', '--no-sandbox', '--disable-gpu'], env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir } }
)
const win = await app.firstWindow()
win.on('pageerror', (e) => console.error('window error:', e.message))
await win.getByText('Your workspace is empty.').waitFor()

// A page with text and an image, made in the window.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8DwnwEJMDEgAUwBAHsTAgN/0qkGAAAAAElFTkSuQmCC',
  'base64'
)
const { pageId, access } = await win.evaluate(async (bytes) => {
  const r = window.rodrigotion
  const page = await r.createPage(null, 'Lesson')
  const file = await r.uploadFile('dot.png', new Uint8Array(bytes), page.id)
  await r.savePageContent(
    page.id,
    JSON.stringify([
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello from the window', styles: {} }] },
      { type: 'image', props: { url: file.url, previewWidth: 120 } }
    ])
  )
  return { pageId: page.id, access: await r.setBrowserAccess(true) }
}, [...png])
if (!access.enabled || !access.url) throw new Error('browser access did not start: ' + JSON.stringify(access))
await win.reload()
await win.locator('.tree-title', { hasText: 'Lesson' }).click()
await win.locator('.bn-editor', { hasText: 'Hello from the window' }).waitFor()

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })

// Without the pass: nothing.
{
  const stranger = await browser.newContext()
  const r = await stranger.request.get(access.address)
  if (r.status() !== 401) throw new Error('no pass, yet got ' + r.status())
  const api = await stranger.request.post(access.address + 'api/listTree', { data: '[]', headers: { 'X-Rodrigotion': '1' } })
  if (api.status() !== 401) throw new Error('API without the pass answered ' + api.status())
  await stranger.close()
}

const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const tab = await context.newPage()
tab.on('pageerror', (e) => console.error('tab error:', e.message))
await tab.goto(access.url)
if (new URL(tab.url()).pathname !== '/') throw new Error('the pass address should lead to / but is ' + tab.url())

// With the pass, but a request without our header (as another site's form would send): refused.
{
  const r = await context.request.post(access.address + 'api/listTree', { data: '[]' })
  if (r.status() !== 403) throw new Error('API without the header answered ' + r.status())
}

// The page and its image.
await tab.locator('.tree-title', { hasText: 'Lesson' }).click()
await tab.locator('.bn-editor', { hasText: 'Hello from the window' }).waitFor()
await tab.waitForFunction(() => {
  const img = document.querySelector('.bn-editor img')
  return img && img.complete && img.naturalWidth > 0 && img.src.startsWith(location.origin + '/files/')
})
if (!(await tab.title()).startsWith('Lesson')) throw new Error('tab title: ' + (await tab.title()))
await tab.screenshot({ path: join(shots, 'browser-1-page.png') })

// Files answer "Range" requests (audio needs them to seek).
{
  const src = await tab.locator('.bn-editor img').getAttribute('src')
  const r = await context.request.get(src, { headers: { Range: 'bytes=0-3' } })
  if (r.status() !== 206 || (await r.body()).length !== 4) throw new Error('range request: ' + r.status())
}

// Typed in the tab → shows in the window; and the stored page still points at the app's own file address.
await tab.locator('.bn-editor p', { hasText: 'Hello from the window' }).click()
await tab.keyboard.press('End')
await tab.keyboard.press('Enter')
await tab.keyboard.type('Written in the browser')
await win.locator('.bn-editor', { hasText: 'Written in the browser' }).waitFor({ timeout: 10_000 })
const stored = await win.evaluate((id) => window.rodrigotion.getPage(id), pageId)
if (!stored.content.includes('rodrigotion-file://file/') || stored.content.includes('/files/')) {
  throw new Error('the image address was saved in its browser form')
}

// Typed in the window → shows in the tab.
await win.locator('.bn-editor p', { hasText: 'Written in the browser' }).click()
await win.keyboard.press('End')
await win.keyboard.press('Enter')
await win.keyboard.type('Back from the window')
await tab.locator('.bn-editor', { hasText: 'Back from the window' }).waitFor({ timeout: 10_000 })

// A page made in the window appears in the tab's sidebar.
await win.evaluate(() => window.rodrigotion.createPage(null, 'Made in the window'))
await tab.locator('.tree-title', { hasText: 'Made in the window' }).waitFor({ timeout: 10_000 })

// Importing with the browser's file picker.
const chooser = tab.waitForEvent('filechooser')
await tab.locator('.sidebar-action', { hasText: 'Import' }).click()
await tab.locator('.menu-item', { hasText: 'Files…' }).click()
await (await chooser).setFiles(importFile)
await tab.locator('.tree-title', { hasText: 'Imported lesson' }).waitFor()
await tab.locator('.bn-editor', { hasText: 'This came in through the browser.' }).waitFor()
await win.locator('.tree-title', { hasText: 'Imported lesson' }).waitFor({ timeout: 10_000 })

// F5 presents (and doesn't reload the tab); the page can still be written in.
await tab.keyboard.press('F5')
await tab.locator('.present-exit').waitFor()
if (await tab.locator('.sidebar').count()) throw new Error('sidebar shown while presenting in the tab')
await tab.screenshot({ path: join(shots, 'browser-2-present.png') })
await tab.keyboard.press('F5')
await tab.locator('.sidebar').waitFor()

// Turning browser access off closes the door.
await win.evaluate(() => window.rodrigotion.setBrowserAccess(false))
const after = await context.request.get(access.address).catch(() => null)
if (after) throw new Error('still answering after browser access was turned off: ' + after.status())

await browser.close()
await app.close()
console.log(`browser smoke test passed; screenshots in ${shots}`)
