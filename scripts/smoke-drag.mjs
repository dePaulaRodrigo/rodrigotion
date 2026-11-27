// Moving blocks with the ⋮⋮ handle (renderer/src/blockDrag.ts): up and down,
// over big images, into and out of columns, from the left margin and side by
// side; checks the order after every drop and that the handles in the 2nd and
// 3rd columns don't cover the column on their left.
// Run with: npm run build && xvfb-run -a node scripts/smoke-drag.mjs
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-dragsmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })
const fixture = (n) => [...readFileSync(new URL(`./fixtures/${n}.png`, import.meta.url))]

const app = await electron.launch({ args: ['.', '--no-sandbox', '--disable-gpu'], env: { ...process.env, RODRIGOTION_DATA_DIR: dataDir } })
const win = await app.firstWindow()
win.on('pageerror', (e) => console.error('page error:', e.message))
await win.setViewportSize({ width: 1400, height: 1700 })
await win.getByText('Your workspace is empty.').waitFor()

const pageId = await win.evaluate(async (imgs) => {
  const r = window.rodrigotion
  const page = await r.createPage(null, 'Economia')
  const up = async (n) => (await r.uploadFile(n + '.png', new Uint8Array(imgs[n]), page.id)).url
  const [small, tall, big] = [await up('small'), await up('tall'), await up('big')]
  const p = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t, styles: {} }] })
  const col = (...children) => ({ type: 'column', props: { width: 1 }, children })
  await r.savePageContent(page.id, JSON.stringify([
    { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'Taxa de Juros', styles: {} }] },
    { type: 'columnList', children: [col(p('o valor do dinheiro no tempo')), col(p('governos -> déficit')), col(p('tomam empréstimos de bancos'))] },
    p('SELIC'),
    { type: 'columnList', children: [col({ type: 'image', props: { url: small } }), col({ type: 'image', props: { url: tall } })] },
    p('Meta de inflação'),
    { type: 'image', props: { url: big } },
    p('EUA 4% aa'),
    p('BR 14%'),
    p('Fim')
  ]))
  return page.id
}, { small: fixture('small'), tall: fixture('tall'), big: fixture('big') })
await win.reload()
await win.locator('.tree-title', { hasText: 'Economia' }).click()
await win.locator('.bn-editor', { hasText: 'Fim' }).waitFor()
await win.waitForFunction(() => [...document.querySelectorAll('.bn-editor img')].every((i) => i.complete && i.naturalWidth > 0))

/** The page as text: blocks with " · ", a row of columns as [a | b,c]. */
const order = () =>
  win.evaluate(() => {
    const label = (el) => {
      if (el.matches('.bn-block-column-list'))
        return '[' + [...el.querySelectorAll(':scope > .bn-block-column')].map((c) => [...c.querySelectorAll(':scope > .bn-block-outer')].map(label).join(',')).join(' | ') + ']'
      const c = el.querySelector(':scope > .bn-block > .bn-block-content')
      const img = c?.querySelector('img')
      return img ? { 600: 'small', 500: 'tall', 2400: 'big' }[img.naturalWidth] : (c?.textContent ?? '').split(' ')[0]
    }
    return [...document.querySelectorAll('.bn-editor > .bn-block-group > :is(.bn-block-outer, .bn-block-column-list)')].map(label).join(' · ')
  })
const expectOrder = async (label, want) => {
  const got = await order()
  if (got !== want) throw new Error(`${label}:\n  expected ${want}\n  got      ${got}`)
}
await expectOrder('start', 'Taxa · [o | governos | tomam] · SELIC · [small | tall] · Meta · big · EUA · BR · Fim')

// The handles beside a block in the 2nd and 3rd column stay out of the column on the left.
for (const t of ['governos', 'tomam']) {
  await win.mouse.move(5, 5)
  await win.locator('.bn-inline-content', { hasText: t }).hover()
  await win.waitForTimeout(300)
  const m = await win.evaluate((t) => {
    const inl = [...document.querySelectorAll('.bn-inline-content')].find((e) => e.textContent.includes(t))
    const handle = document.querySelector('.bn-side-menu [draggable="true"]').getBoundingClientRect()
    return { handleLeft: handle.left, handleRight: handle.right, leftColumnRight: inl.closest('.bn-block-column').previousElementSibling.getBoundingClientRect().right, textLeft: inl.getBoundingClientRect().left }
  }, t)
  if (m.handleLeft < m.leftColumnRight - 1 || m.handleRight > m.textLeft + 1) throw new Error(`handle beside "${t}" overlaps: ${JSON.stringify(m)}`)
}
await win.screenshot({ path: join(shots, 'drag-0-columns.png') })

const box = (loc) => loc.boundingBox()
const text = (t) => win.locator('.bn-inline-content', { hasText: t }).first()
const image = async (w) =>
  win.locator('.bn-editor img').evaluateAll((list, w) => {
    const r = list.find((i) => i.naturalWidth === w).getBoundingClientRect()
    return { x: r.left, y: r.top, width: r.width, height: r.height }
  }, w)

/** Grabs the handle beside `source` (a text or an image width) and drops at the last point. */
async function drag(source, path) {
  const target = typeof source === 'number' ? win.locator('.bn-editor img').nth(await win.locator('.bn-editor img').evaluateAll((l, w) => l.findIndex((i) => i.naturalWidth === w), source)) : text(source)
  await win.mouse.move(5, 5)
  await target.hover()
  const tb = await box(target)
  let h
  for (let i = 0; i < 30; i++) {
    await win.waitForTimeout(100)
    h = await box(win.locator('.bn-side-menu [draggable="true"]'))
    if (h && h.y + h.height / 2 >= tb.y - 4 && h.y + h.height / 2 <= tb.y + Math.min(tb.height, 60) + 4) break
  }
  await win.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await win.mouse.down()
  await win.mouse.move(h.x + 10, h.y + 10, { steps: 3 })
  for (const [x, y] of path) {
    await win.mouse.move(x, y, { steps: 4 })
    await win.waitForTimeout(80)
  }
  await win.mouse.up()
  await win.waitForTimeout(500)
}
const editor = await box(win.locator('.bn-editor'))
const midX = editor.x + editor.width / 2
const textRight = editor.x + editor.width - 54 - 8
const mid = async (t) => { const b = await box(text(t)); return b.y + b.height / 2 }

// A big image onto the top half of a paragraph: above it.
await drag(2400, [[midX, await mid('Meta')], [midX, (await mid('SELIC')) - 4]])
await expectOrder('big image above SELIC', 'Taxa · [o | governos | tomam] · big · SELIC · [small | tall] · Meta · EUA · BR · Fim')
// A paragraph onto the lower part of a big image: below it (here: where it already is).
{ const b = await image(2400); await drag('SELIC', [[midX, b.y + b.height * 0.5], [midX, b.y + b.height * 0.8]]) }
await expectOrder('SELIC below the big image', 'Taxa · [o | governos | tomam] · big · SELIC · [small | tall] · Meta · EUA · BR · Fim')
// Into a column, under its image.
{ const b = await image(500); await drag('Fim', [[b.x + b.width / 2, b.y + b.height * 0.5], [b.x + b.width / 2, b.y + b.height * 0.9]]) }
await expectOrder('Fim into column 2', 'Taxa · [o | governos | tomam] · big · SELIC · [small | tall,Fim] · Meta · EUA · BR')
// Out of a column, to the top of the page (the row keeps its other columns).
await drag('governos', [[midX, await mid('Taxa')], [midX, (await mid('Taxa')) - 6]])
await expectOrder('governos to the top', 'governos · Taxa · [o | tomam] · big · SELIC · [small | tall,Fim] · Meta · EUA · BR')
// With the mouse over the left margin (where the handles are).
await drag('BR', [[editor.x + 10, await mid('EUA')], [editor.x + 10, (await mid('EUA')) - 5]])
await expectOrder('BR from the margin', 'governos · Taxa · [o | tomam] · big · SELIC · [small | tall,Fim] · Meta · BR · EUA')
// Side by side: onto a paragraph's right edge.
{ const y = await mid('SELIC'); await drag('EUA', [[textRight - 40, y], [textRight, y]]) }
await expectOrder('EUA beside SELIC', 'governos · Taxa · [o | tomam] · big · [SELIC | EUA] · [small | tall,Fim] · Meta · BR')
// A third column in an existing row: onto a column's right edge.
{ const b = await image(500); await drag('Meta', [[b.x + b.width - 40, b.y + b.height / 2], [b.x + b.width - 6, b.y + b.height / 2]]) }
await expectOrder('Meta as a third column', 'governos · Taxa · [o | tomam] · big · [SELIC | EUA] · [small | tall,Fim | Meta] · BR')
// A big image beside a paragraph.
{ const y = await mid('BR'); await drag(2400, [[textRight - 40, y], [textRight, y]]) }
await expectOrder('big image beside BR', 'governos · Taxa · [o | tomam] · [SELIC | EUA] · [small | tall,Fim | Meta] · [BR | big]')
await win.screenshot({ path: join(shots, 'drag-1-after.png') })

// Saved as shown, each block once.
await win.waitForTimeout(800)
const saved = await win.evaluate((id) => window.rodrigotion.getPage(id), pageId)
for (const t of ['SELIC', 'EUA 4% aa', 'Meta de inflação', 'BR 14%', 'Fim', 'governos']) {
  const n = saved.content.split(t).length - 1
  if (n !== 1) throw new Error(`"${t}" saved ${n} times`)
}
// No drop line left behind.
if (await win.locator('.block-drop-line, .prosemirror-dropcursor-vertical, .prosemirror-dropcursor-block').evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().width > 0 && e.isConnected).length)) {
  throw new Error('a drop line was left on screen')
}

// Cropping (right-click on a picture): a circle from the big one, A4 portrait from the small one.
async function crop(width, shape, move) {
  const img = win.locator('.bn-editor img').nth(await win.locator('.bn-editor img').evaluateAll((l, w) => l.findIndex((i) => i.naturalWidth === w), width))
  await img.click({ button: 'right' })
  await win.locator('.menu-item', { hasText: shape }).click()
  const frame = win.locator('.crop-frame')
  await frame.waitFor()
  if (move) {
    const f = await frame.boundingBox()
    await win.mouse.move(f.x + f.width / 2, f.y + f.height / 2)
    await win.mouse.down()
    await win.mouse.move(f.x + f.width / 2 + move, f.y + f.height / 2, { steps: 5 })
    await win.mouse.up()
  }
  await win.screenshot({ path: join(shots, `crop-${shape.replace(/ /g, '-')}.png`) })
  await win.locator('.crop-buttons .primary-button').click()
  await frame.waitFor({ state: 'detached' })
}
await crop(2400, 'Circle', 200)
await win.waitForFunction(() => [...document.querySelectorAll('.bn-editor img')].some((i) => i.naturalWidth === 1400 && i.complete), null, { timeout: 10_000 })
const circle = await win.evaluate(async () => {
  const shown = [...document.querySelectorAll('.bn-editor img')].find((i) => i.naturalWidth === 1400)
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.src = shown.currentSrc
  await img.decode()
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0)
  return { w: img.naturalWidth, h: img.naturalHeight, cornerAlpha: ctx.getImageData(5, 5, 1, 1).data[3], middleAlpha: ctx.getImageData(700, 700, 1, 1).data[3] }
})
const cv = circle
if (cv.w !== 1400 || cv.h !== 1400 || cv.cornerAlpha !== 0 || cv.middleAlpha !== 255) throw new Error('circle crop: ' + JSON.stringify(cv))
await crop(600, 'A4 portrait')
const portrait = await (await win.waitForFunction(() => {
  const img = [...document.querySelectorAll('.bn-editor img')].find((i) => i.complete && i.naturalHeight === 400)
  return img ? { w: img.naturalWidth, h: img.naturalHeight } : null
}, null, { timeout: 10_000 })).jsonValue()
if (Math.abs(portrait.w / portrait.h - 210 / 297) > 0.01) throw new Error('A4 portrait crop: ' + JSON.stringify(portrait))
await win.screenshot({ path: join(shots, 'crop-after.png') })

await app.close()
console.log(`drag smoke test passed; screenshots in ${shots}`)
