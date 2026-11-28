// Starts the built app against a throw-away data folder, clicks through the
// basics and saves screenshots. Run with: npm run build && node scripts/smoke.mjs
// (on a machine without a screen: xvfb-run node scripts/smoke.mjs)
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataDir = process.env.RODRIGOTION_DATA_DIR ?? mkdtempSync(join(tmpdir(), 'rodrigotion-smoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })

// Files to import, shaped like Notion's exports.
const importDir = join(dataDir, 'import')
mkdirSync(importDir, { recursive: true })
const { writeFileSync: write } = await import('node:fs')
write(join(importDir, 'Food lesson 0123456789abcdef0123456789abcdef.html'), `<html><head><title>Food lesson</title></head><body><article class="page">
<header><div class="page-header-icon"><span class="icon">🍕</span></div><h1 class="page-title">Food lesson</h1><table class="properties"><tr><th>Level</th><td>A2</td></tr></table></header>
<div class="page-body">
<p class="block-color-gray_background">Gray paragraph with <mark class="highlight-red">red words</mark>.</p>
<figure class="block-color-gray_background callout" style="white-space:pre-wrap;display:flex"><div style="font-size:1.5em"><span class="icon">🍕</span></div><div style="width:100%">Callout text</div></figure>
<ul class="toggle"><li><details open=""><summary>Toggle title</summary><p>Hidden answer</p></details></li></ul>
<div class="column-list"><div class="column"><p>Left column</p></div><div class="column"><p>Right column</p></div></div>
</div></article></body></html>`)
write(join(importDir, 'Travel abcdefabcdefabcdefabcdefabcdefab.md'), '# Travel\n\nLevel: B1\n\n<aside>\n💡 Pack light!\n\n</aside>\n\n- bullet one\n- bullet two\n')
write(join(importDir, '6180dfa2-9fc1-403a-8600-56aa11bb22cc.md'), '## Listening — Dolly Parton\n\nhttps://www.youtube.com/watch?v=ahEsjxTCRwM\n\nattachment:7e926fe6-fa28-4033-beed-1de715c34151:Dolly_s_House.mp4\n\n![Dolly Parton 2](attachment:1111:missing.jpg)\n')
{
  const { zipSync, strToU8 } = await import('fflate')
  const id = ' 0123456789abcdef0123456789abcdef'
  write(
    join(importDir, 'Notion export.zip'),
    zipSync({
      [`Lessons${id}.csv`]: strToU8('Name,Level\nFood,A2\n'),
      [`Lessons${id}_all.csv`]: strToU8(`Name,Level,Done,Subjects,Date,Students\nFood,A2,Yes,"Grammar, Vocabulary","November 25, 2026",Caio (Students%20${id.trim()}/Caio%20${id.trim()}.md)\nTravel,B1,No,Grammar,,\nAirport,A2,No,,,\n`),
      [`Students${id}.csv`]: strToU8('Name\nCaio\n'),
      [`Students${id}/Caio${id}.md`]: strToU8('# Caio\n\nA1 student.\n'),
      [`Lessons${id}/Food${id}.md`]: strToU8('# Food\n\nLevel: A2\nDone: Yes\n\nWhat did you eat today?\n')
    })
  )
}
write(join(importDir, 'Vocabulary.csv'), 'Word,Meaning\nbread,"pão, de forma"\neggs,ovos\n')
const pdfDir = join(dataDir, 'pdfs')
mkdirSync(pdfDir, { recursive: true })
const launch = () =>
  electron.launch({
    // --no-sandbox: test machines (CI, containers) lack the setuid sandbox helper.
    args: ['.', '--no-sandbox', '--disable-gpu'],
    env: {
      ...process.env,
      RODRIGOTION_DATA_DIR: dataDir,
      RODRIGOTION_PDF_DIR: pdfDir,
      RODRIGOTION_IMPORT_FILES: ['Food lesson 0123456789abcdef0123456789abcdef.html', 'Travel abcdefabcdefabcdefabcdefabcdefab.md', 'Vocabulary.csv']
        .map((f) => join(importDir, f))
        .concat(join(importDir, '6180dfa2-9fc1-403a-8600-56aa11bb22cc.md'))
        .concat(join(importDir, 'Notion export.zip'))
        .concat(join(pdfDir, 'teacher.pdf')) // made earlier in this run
        .join('|')
    }
  })

// Screenshots are a help, not part of the test: some headless machines can't take them.
const shot = async (name) => {
  try {
    await win.screenshot({ path: join(shots, name) })
  } catch (e) {
    console.warn(`screenshot ${name} skipped: ${e.message.split('\n')[0]}`)
  }
}

let app = await launch()
let win = await app.firstWindow()
win.on('pageerror', (e) => console.error('page error:', e.message))
await win.setViewportSize({ width: 1280, height: 800 })
await win.getByText('Your workspace is empty.').waitFor()
await shot('1-empty.png')

// Waits until the newly created, empty page is the one on screen.
const newPage = () => win.waitForFunction(() => document.querySelector('.page-title')?.value === '')
// Waits until the page with this title is the one on screen.
const onPage = (t) => win.waitForFunction((t) => document.querySelector('.page-title')?.value === t, t)

// Create a top-level page and type a title.
await win.keyboard.press('Control+n')
await newPage()
await win.locator('.page-title').fill('Conversation Classes')
// Type into the page body: Enter in the title moves into it; "## " makes a heading.
await win.locator('.page-title').press('Enter')
await win.keyboard.type('## Warm-up')
await win.keyboard.press('Enter')
await win.keyboard.type('What did you eat today?')
await win.locator('.bn-editor h2', { hasText: 'Warm-up' }).waitFor()
// Dragging a selection out into the left margin stops at the start of the line
// under the mouse, instead of jumping to the top of the page.
{
  const box = await win.locator('.bn-editor p', { hasText: 'What did you eat' }).boundingBox()
  const y = box.y + box.height / 2
  await win.mouse.move(box.x + box.width - 2, y)
  await win.mouse.down()
  await win.mouse.move(box.x + 40, y, { steps: 4 })
  const page = await win.locator('.page-area').boundingBox()
  await win.mouse.move(page.x + 5, y, { steps: 8 })
  const picked = await win.evaluate(() => window.getSelection().toString())
  await win.mouse.up()
  if (picked.includes('Warm-up') || !picked.includes('What did you')) throw new Error('margin drag selected: ' + JSON.stringify(picked))
  await win.locator('.bn-editor p', { hasText: 'What did you eat' }).click()
  await win.keyboard.press('End')
}
// The + and ⋮⋮ beside a heading are centred on its text (BlockNote put them too low).
{
  await win.locator('.bn-editor h2', { hasText: 'Warm-up' }).hover()
  await win.waitForTimeout(200)
  const off = await win.evaluate(() => {
    const h = document.querySelector('.bn-editor h2').getBoundingClientRect()
    const d = document.querySelector('.bn-side-menu [draggable="true"]').getBoundingClientRect()
    return d.top + d.height / 2 - (h.top + h.height / 2)
  })
  if (Math.abs(off) > 3) throw new Error('drag handle off the heading by ' + off + 'px')
  await win.locator('.bn-editor p', { hasText: 'What did you eat' }).click()
  await win.keyboard.press('End')
}
// Custom blocks from the slash menu.
const slash = async (name) => {
  await win.keyboard.press('Enter')
  await win.keyboard.type('/' + name)
  await win.locator('.bn-suggestion-menu-item').first().waitFor()
  await win.keyboard.press('Enter')
}
await win.keyboard.press('End')
await slash('callout')
await win.keyboard.type('Remember: past simple!')
await slash('teacher')
await win.keyboard.type('Answer key: ate, drank')
await slash('youtube')
await win.locator('.embed-input input').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')
await win.locator('.embed-input input').press('Enter')
await win.locator('.embed-frame iframe').waitFor()
const src = await win.locator('.embed-frame iframe').getAttribute('src')
if (src !== 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42') throw new Error('bad embed ' + src)
await win.locator('.callout', { hasText: 'past simple' }).waitFor()
await win.locator('.teacher-note', { hasText: 'Answer key' }).waitFor()
await shot('2c-blocks.png')

// Presentation mode: F5 hides the sidebar but the page can still be written in; F5 again brings everything back.
await win.keyboard.press('F5')
await win.locator('.present-exit').waitFor()
if (await win.locator('.sidebar').count()) throw new Error('sidebar shown while presenting')
if (!(await win.locator('.bn-editor[contenteditable="true"]').count())) throw new Error('not editable while presenting')
if (await win.locator('.teacher-note').isVisible()) throw new Error('teacher note shown while presenting')
await shot('2e-present.png')
await win.keyboard.press('F5')
await win.locator('.bn-editor[contenteditable="true"]').waitFor()
// The « button hides the sidebar; » in the top bar brings it back.
await win.locator('.sidebar').hover()
await win.locator('.sidebar-hide').click()
await win.locator('.topbar-button[title^="Show sidebar"]').click()
await win.locator('.sidebar').waitFor()
if (await win.evaluate(() => document.documentElement.spellcheck)) throw new Error('spellcheck on')

// PDFs: the student one leaves out the teacher-only block.
for (const variant of ['student', 'teacher']) {
  await win.locator('.topbar-button[title="More"]').click()
  await win.getByText(variant === 'student' ? 'Export PDF for students' : 'Export PDF with teacher notes').click()
  await win.getByText('PDF saved').waitFor()
  await win.locator('.toast').waitFor({ state: 'detached', timeout: 6000 }).catch(() => {})
}

// History: leave and come back so the session is recorded, add a line, then restore the earlier version.
const openHistory = async () => {
  await win.locator('.topbar-button[title="More"]').click()
  await win.getByText('Page history').click()
  await win.locator('.history-item').first().waitFor()
}
// Opening the history ends the current editing session, making a first entry.
await openHistory()
await win.keyboard.press('Escape')
await win.locator('.bn-editor p', { hasText: 'What did you eat' }).click()
await win.keyboard.press('End')
await win.keyboard.type(' DELETE-ME')
await win.waitForTimeout(700)
await openHistory()
await win.locator('.piece-added', { hasText: 'DELETE-ME' }).waitFor()
await shot('2d-history.png')
await win.locator('.history-item').nth(1).click()
await win.getByText('Restore this version').click()
await win.getByText('Version restored').waitFor()
await win.waitForTimeout(300)
if ((await win.locator('.bn-editor').innerText()).includes('DELETE-ME')) throw new Error('restore did not work')
// Selecting text shows nothing; clicking on the selection opens the box.
const line = win.locator('.bn-editor p', { hasText: 'What did you eat' })
await line.dblclick({ position: { x: 12, y: 10 } }) // selects "What"
await win.waitForTimeout(300)
if (await win.locator('.bn-formatting-toolbar, .bn-toolbar, .block-menu').count()) throw new Error('box opened on selection alone')
await line.click({ position: { x: 12, y: 10 } }) // click on the selected word
await win.locator('.block-menu').waitFor()
if (!(await win.locator('.block-menu-format').count())) throw new Error('formatting row missing with text selected')
await win.locator('.block-menu-item', { hasText: 'Color' }).hover()
await shot('2b-box-color.png')
await win.locator('.block-menu-item', { hasText: 'Gray background' }).click()
await win.locator('.bn-editor [data-background-color="gray"]', { hasText: 'What did you eat' }).first().waitFor()
// Turn into: the heading becomes a toggle heading and back.
await win.locator('.bn-editor h2', { hasText: 'Warm-up' }).click({ button: 'right' })
await win.locator('.block-menu-item', { hasText: 'Turn into' }).hover()
await shot('2b-box-turn.png')
await win.locator('.block-submenu .block-menu-item', { hasText: 'Bulleted list' }).click()
await win.locator('.bn-editor [data-content-type="bulletListItem"]', { hasText: 'Warm-up' }).waitFor()
await win.locator('.bn-editor [data-content-type="bulletListItem"]', { hasText: 'Warm-up' }).click({ button: 'right' })
await win.locator('.block-menu-item', { hasText: 'Turn into' }).hover()
await win.locator('.block-submenu .block-menu-item', { hasText: /^H2 Heading 2$/ }).click()
await win.locator('.bn-editor h2', { hasText: 'Warm-up' }).waitFor()
// The drag handle (⋮⋮) opens the box for the whole block, as in Notion.
await win.locator('.bn-editor p', { hasText: 'What did you eat' }).hover()
await win.locator('.bn-side-menu [draggable="true"]').click()
await win.locator('.block-menu-item', { hasText: 'Duplicate' }).waitFor()
await shot('2b-handle-menu.png')
await win.locator('.block-menu-item', { hasText: 'Turn into' }).hover()
await win.locator('.block-submenu .block-menu-item', { hasText: 'Quote' }).click()
await win.locator('.bn-editor blockquote', { hasText: 'What did you eat' }).waitFor()
// Add two pages inside it.
const addInside = async (title) => {
  const row = win.locator('.sidebar .tree-row', { hasText: title }).first()
  await row.hover()
  await row.locator('button[title="Add a page inside"]').click()
}
await addInside('Conversation Classes')
await newPage()
await win.locator('.page-title').fill('Food & Cooking')
await win.locator('.crumb', { hasText: 'Conversation Classes' }).click()
await onPage('Conversation Classes')
await addInside('Conversation Classes')
await newPage()
await win.locator('.page-title').fill('Travelling')
await win.waitForTimeout(500)
await shot('2-nested.png')

// Trash one and look at the trash.
await win.locator('.topbar-button[title="More"]').click()
await win.getByText('Move to trash').click()
await win.locator('.sidebar-footer .sidebar-action').first().click()
await win.locator('.trash-row', { hasText: 'Travelling' }).waitFor()
await shot('3-trash.png')
await win.keyboard.press('Escape')

// Start typing a title, then kill the app without letting it close properly.
await win.locator('.tree-title', { hasText: 'Food & Cooking' }).click()
await onPage('Food & Cooking')
await win.locator('.page-title').fill('Food & Cooking (edited)')
await win.waitForTimeout(600)
app.process().kill('SIGKILL')

app = await launch()
win = await app.firstWindow()
await win.setViewportSize({ width: 1280, height: 800 })
await win.locator('.tree-title', { hasText: 'Conversation Classes' }).click()
await onPage('Conversation Classes')
await win.locator('.bn-editor').waitFor()
const body = await win.locator('.bn-editor').innerText()
console.log('body after force-kill:', JSON.stringify(body))
if (!body.includes('What did you eat today?')) process.exit(1)
await win.locator('.subpage-link', { hasText: 'Food & Cooking' }).click()
await win.locator('.page-title').waitFor()
const parent = await win.locator('.tree-title').first().textContent()
console.log('parent title:', JSON.stringify(parent))
const title = await win.locator('.page-title').inputValue()
console.log('title after force-kill:', JSON.stringify(title))
await win.keyboard.press('Control+p')
await win.locator('.panel-search').fill('voce comeu')
await win.locator('.panel-search').fill('what did YOU eat')
await win.locator('.find-snippet', { hasText: 'What did you eat today?' }).waitFor()
await shot('5-search.png')
await win.keyboard.press('Escape')
await win.getByText('☺ Add icon').click({ force: true })
await shot('6-icon-picker.png')
await win.locator('.icon-cell', { hasText: '🍳' }).click()
await win.locator('.page-icon', { hasText: '🍳' }).waitFor({ timeout: 5000 })
await shot('4-after-restart.png')
// Files: store a tiny PNG through the app and check the window can show it.
const imageOk = await win.evaluate(async () => {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const { url } = await window.rodrigotion.uploadFile('dot.png', bytes, null)
  const img = new Image()
  img.src = url
  await img.decode()
  return img.naturalWidth === 1
})
console.log('stored image shows:', imageOk)
if (!imageOk) process.exit(1)

// Import: Notion-style HTML and Markdown, and a CSV.
await win.locator('.sidebar-action', { hasText: 'Import' }).click()
await win.locator('.menu-item', { hasText: 'Files…' }).click()
await win.getByText('Imported 7 pages').waitFor()
// A Notion database export becomes a database, with guessed column types and row pages.
await win.locator('.tree-title', { hasText: /^Lessons$/ }).click()
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.tag', { hasText: 'Vocabulary' }).waitFor()
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.cell-date', { hasText: '2026' }).waitFor()
if ((await win.locator('.db-table tbody tr').count()) !== 3) throw new Error('expected 3 rows from Lessons_all.csv')
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.relation-chip', { hasText: 'Caio' }).waitFor()
if ((await win.locator('.tree-row', { hasText: 'Food lesson' }).innerText()).indexOf('🍕') === -1 && !(await win.locator('.tree-row', { hasText: 'Food lesson' }).locator('.emoji-icon', { hasText: '🍕' }).count())) throw new Error('page icon not imported')
await shot('9-import-database.png')
await win.locator('.db-table tbody tr', { hasText: 'Food' }).hover()
await win.locator('.db-table tbody tr', { hasText: 'Food' }).locator('.db-open').click()
await win.locator('.bn-editor', { hasText: 'What did you eat today?' }).waitFor()
if ((await win.locator('.bn-editor').innerText()).includes('Level: A2')) throw new Error('property lines left in the row page')
await win.locator('.tree-title', { hasText: 'Listening — Dolly Parton' }).click()
await win.locator('.embed-frame iframe').waitFor()
await win.locator('.bn-editor', { hasText: 'Dolly_s_House.mp4: video file not imported' }).waitFor()
await win.locator('.bn-editor', { hasText: 'Dolly Parton 2 — missing.jpg: file not found' }).waitFor()
await shot('9-import-notion-md.png')
await win.locator('.tree-title', { hasText: 'Food lesson' }).click()
await win.locator('.callout', { hasText: 'Callout text' }).waitFor()
await win.locator('.bn-editor [data-background-color="gray"]', { hasText: 'Gray paragraph' }).first().waitFor()
await win.locator('.bn-editor [data-style-type="textColor"][data-value="red"]', { hasText: 'red words' }).waitFor()
await win.locator('.bn-editor', { hasText: 'Hidden answer' }).waitFor()
await win.locator('.bn-block-column', { hasText: 'Right column' }).waitFor()
await shot('9-import-html.png')
await win.locator('.tree-title', { hasText: 'Travel' }).click()
await win.locator('.callout', { hasText: 'Pack light!' }).waitFor()
await win.locator('.bn-editor li, .bn-editor [data-content-type="bulletListItem"]', { hasText: 'bullet two' }).first().waitFor()
await win.locator('.tree-title', { hasText: 'Vocabulary' }).click()
await win.locator('.db-table td', { hasText: 'pão, de forma' }).first().waitFor()
await shot('9-import-csv.png')
await win.locator('.tree-title', { hasText: /^teacher$/ }).click()
await win.locator('.bn-editor', { hasText: 'Answer key: ate, drank' }).waitFor()
await shot('9-import-pdf.png')

// Notion's slash names: /h1, /todo, /red background.
await win.locator('.bn-editor p', { hasText: 'Answer key' }).first().click()
await win.keyboard.press('Control+End')
await win.keyboard.press('Enter')
for (const [cmd, text, item] of [['h1', 'Big heading', 'Heading 1'], ['todo', 'Buy bread', 'To-do list']]) {
  await win.keyboard.type('/' + cmd)
  // Wait until the menu has filtered down to the item, or Enter can pick another.
  await win.locator('.bn-suggestion-menu-item').first().filter({ hasText: item }).waitFor()
  await win.keyboard.press('Enter')
  await win.keyboard.type(text)
  await win.keyboard.press('Enter')
}
await win.keyboard.press('ArrowUp')
await win.keyboard.press('End')
await win.keyboard.press('Enter')
await win.keyboard.type('Gray words')
await win.keyboard.type('/gray background')
await win.locator('.bn-suggestion-menu-item').first().waitFor()
await win.keyboard.press('Enter')
await win.locator('.bn-editor h1', { hasText: 'Big heading' }).waitFor()
await win.locator('.bn-editor [data-content-type="checkListItem"]', { hasText: 'Buy bread' }).waitFor()
await win.locator('.bn-editor [data-background-color="gray"]', { hasText: 'Gray words' }).first().waitFor()
// "50. " starts a numbered list at 50.
await win.keyboard.press('Control+End')
await win.keyboard.press('Enter')
await win.keyboard.type('50. Fifty')
await win.keyboard.press('Enter')
await win.keyboard.type('Fifty-one')
const numbers = await win.evaluate(() =>
  [...document.querySelectorAll('.bn-block-content[data-content-type="numberedListItem"]')].map((el) => getComputedStyle(el, '::before').content)
)
console.log('numbered list markers:', numbers.join(' '))
if (!numbers.includes('"50."') || !numbers.includes('"51."')) throw new Error('list did not start at 50')

// Dark theme and the serif font, chosen in settings.
await win.keyboard.press('Control+,')
await win.locator('.choice', { hasText: 'Dark' }).click()
await win.locator('.choice', { hasText: 'Serif' }).click()
await shot('7-settings-dark.png')
await win.keyboard.press('Escape')
await shot('8-dark-page.png')
const theme = await win.evaluate(() => document.documentElement.dataset.theme)
console.log('theme:', theme)
if (theme !== 'dark') process.exit(1)
await app.close()
console.log('screenshots in', shots)
console.log('pdfs in', pdfDir)
// Text check of the PDFs needs pdftotext (poppler); skipped where it's missing.
try {
  const { execFileSync } = await import('node:child_process')
  const text = (v) => execFileSync('pdftotext', [join(pdfDir, `${v}.pdf`), '-'], { encoding: 'utf8' })
  const student = text('student')
  const teacher = text('teacher')
  console.log('student pdf has answer key:', student.includes('Answer key'), '| teacher pdf has it:', teacher.includes('Answer key'))
  if (student.includes('Answer key') || !teacher.includes('Answer key') || student.includes('for commands')) process.exit(1)
} catch (e) {
  if (e.code !== 'ENOENT') throw e
}
if (title !== 'Food & Cooking (edited)' || parent !== 'Conversation Classes') process.exit(1)
