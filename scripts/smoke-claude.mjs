// End-to-end check of the Claude connector: the built app runs on a
// throw-away data folder, and this script plays Claude desktop: it starts the
// helper (claude-bridge.cjs) the same way Claude desktop does and talks to it.
// Run with: npm run build && xvfb-run -a node scripts/smoke-claude.mjs
import { _electron as electron } from 'playwright-core'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const require = createRequire(import.meta.url)
const electronBin = require('electron')
const dataDir = mkdtempSync(join(tmpdir(), 'rodrigotion-claudesmoke-'))
const shots = process.env.SHOTS_DIR ?? join(dataDir, 'screenshots')
mkdirSync(shots, { recursive: true })
const infoFile = join(dataDir, 'claude-connector.json')
const fail = (msg) => {
  throw new Error(msg)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function launchApp() {
  const app = await electron.launch({
    args: ['.', '--no-sandbox', '--disable-gpu'],
    // The test machine runs as root, where Chromium needs --no-sandbox; so does the copy the helper starts.
    env: { ...process.env, XDG_CONFIG_HOME: join(dataDir, 'config'), RODRIGOTION_DATA_DIR: dataDir, RODRIGOTION_LAUNCH_ARGS: '--no-sandbox --disable-gpu' }
  })
  const win = await app.firstWindow()
  win.on('pageerror', (e) => console.error('page error:', e.message))
  await win.setViewportSize({ width: 1300, height: 860 })
  return { app, win }
}

let { app, win } = await launchApp()
const shot = async (name) => {
  try {
    await win.screenshot({ path: join(shots, name) })
  } catch {
    /* optional */
  }
}
await win.getByText('Your workspace is empty.').waitFor()

// Rodrigo's setup: a lesson (read-only, the default) and an area Claude may edit.
const ids = await win.evaluate(async () => {
  const api = window.rodrigotion
  const lesson = await api.createPage(null, 'Food lesson')
  await api.savePageContent(lesson.id, JSON.stringify([{ id: 'l1', type: 'paragraph', content: [{ type: 'text', text: 'Original lesson', styles: {} }] }]))
  const area = await api.createPage(null, "Claude's Page")
  await api.setClaudeAccess(area.id, 'write')
  return { lesson: lesson.id, area: area.id }
})

for (let i = 0; i < 50 && !(existsSync(infoFile) && JSON.parse(readFileSync(infoFile, 'utf8')).port); i++) await sleep(100)
const info = JSON.parse(readFileSync(infoFile, 'utf8'))
if (!info.port) fail('connector did not start')
if (process.platform !== 'win32' && (statSync(infoFile).mode & 0o077) !== 0) fail('connector file is readable by others')
const bridgePath = join(dataDir, 'claude-bridge.cjs')
if (!existsSync(bridgePath)) fail('bridge not copied to the data folder')

// ---- the helper, started the way Claude desktop starts it ---------------------
const bridge = spawn(electronBin, [bridgePath], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', RODRIGOTION_DATA_DIR: dataDir },
  stdio: ['pipe', 'pipe', 'inherit']
})
const waiting = new Map()
createInterface({ input: bridge.stdout }).on('line', (line) => {
  const msg = JSON.parse(line)
  waiting.get(msg.id)?.(msg)
  waiting.delete(msg.id)
})
let nextId = 1
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    const t = setTimeout(() => reject(new Error(`no answer to ${method}`)), 90_000)
    waiting.set(id, (m) => {
      clearTimeout(t)
      resolve(m)
    })
    bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args })
  if (r.error) fail(`${name}: ${r.error.message}`)
  return { text: r.result.content[0].text, isError: r.result.isError }
}

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
if (init.result.serverInfo.name !== 'rodrigotion') fail('bad initialize')
bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
const tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name)
console.log('tools:', tools.join(', '))

// Read-only lesson: refused, unchanged.
const refused = await call('write_page', { page_id: ids.lesson, markdown: 'hacked', mode: 'replace' })
if (!refused.isError || !/read-only/.test(refused.text)) fail('write to read-only page was not refused')
console.log('refused:', refused.text)

// A worksheet in Claude's area, written in Markdown with the app's own blocks.
const created = await call('create_page', {
  parent_id: ids.area,
  title: 'Worksheet: food',
  icon: '📝',
  markdown:
    '## Warm-up\n\nAnswer the questions **out loud**.\n\n<aside>💡 Use *would like* to order politely.</aside>\n\n<teacher>Answer key: 1b, 2a</teacher>\n\n- pie\n- chips\n\n| Word | Meaning |\n| --- | --- |\n| pie | torta |\n\n[Page: Food lesson](page:' +
    ids.lesson +
    ')'
})
if (created.isError) fail(created.text)
const sheet = created.text.match(/id:([\w-]+)/)[1]
const outline = await call('read_page', { page_id: sheet, format: 'outline' })
console.log(outline.text.split('---')[1].trim())
for (const t of ['heading', 'callout', 'teacherNote', 'bulletListItem', 'table', 'pageLink']) {
  if (!new RegExp(`  ${t}`).test(outline.text)) fail(`missing ${t} block`)
}

// The page is open in the window while Claude edits it: the change shows at once.
await win.locator('.tree-row', { hasText: "Claude's Page" }).click()
await win.locator('.subpage-link', { hasText: 'Worksheet: food' }).click()
await win.locator('.callout').waitFor()
await win.locator('.claude-pill.write').waitFor()
// Rodrigo is typing (not yet saved) when Claude changes the page.
await win.locator('.bn-editor h2').click()
await win.keyboard.press('End')
await win.keyboard.type(' (5 min)')
const calloutId = outline.text.match(/^(\S+) {2}callout/m)[1]
const edit = await call('edit_blocks', {
  page_id: sheet,
  operations: [
    { op: 'update', id: calloutId, props: { backgroundColor: 'yellow' } },
    { op: 'insert', after: calloutId, markdown: 'Added by Claude while the page was open.' }
  ]
})
if (edit.isError) fail(edit.text)
await win.locator('.bn-editor', { hasText: 'Added by Claude while the page was open.' }).waitFor({ timeout: 10_000 })
await win.locator('.bn-editor h2', { hasText: 'Warm-up (5 min)' }).waitFor({ timeout: 5_000 })
await shot('claude-1-page.png')

// Database rows by column and option names.
const dbId = await win.evaluate(async (areaId) => {
  const api = window.rodrigotion
  const d = await api.createDatabase(areaId, false, 'Class log')
  const level = await api.addProperty(d.id, 'select', 'Level', {})
  await api.addOption(d.id, level.id, 'B1')
  await api.addProperty(d.id, 'checkbox', 'Done', {})
  return d.id
}, ids.area)
const row = await call('create_row', { database_id: dbId, title: 'Class 1', properties: { Level: 'B1', Done: true } })
if (row.isError) fail(row.text)
const q = JSON.parse((await call('query_database', { database_id: dbId })).text)
if (q.rows[0].Level !== 'B1' || q.rows[0].Done !== true) fail('row values wrong')

// History: Claude's change is there to undo; the activity list shows what happened.
const hist = await win.evaluate((id) => window.rodrigotion.listHistory(id), sheet)
if (!hist.some((h) => h.actor === 'claude')) fail("no Claude entry in history")
await win.keyboard.press('Control+,')
await win.locator('.claude-activity li').first().waitFor()
await win.locator('.claude-settings').scrollIntoViewIfNeeded()
await shot('claude-2-settings.png')
// "Add to Claude desktop" keeps the other connectors already in Claude's settings.
const claudeConfig = join(dataDir, 'config', 'Claude', 'claude_desktop_config.json')
mkdirSync(join(dataDir, 'config', 'Claude'), { recursive: true })
writeFileSync(claudeConfig, JSON.stringify({ mcpServers: { other: { command: 'x' } }, theme: 'dark' }))
await win.getByRole('button', { name: 'Add to Claude desktop' }).click()
await win.getByText('Rubicon is in Claude desktop').waitFor()
const written = JSON.parse(readFileSync(claudeConfig, 'utf8'))
if (!written.mcpServers.other || written.theme !== 'dark') fail('other Claude settings were lost')
if (written.mcpServers.rodrigotion.args[0] !== bridgePath || written.mcpServers.rodrigotion.env.ELECTRON_RUN_AS_NODE !== '1') fail('bad Claude entry')
console.log('Claude desktop entry:', JSON.stringify(written.mcpServers.rodrigotion))
await win.keyboard.press('Escape')

// ---- the app is closed: the helper still lists tools, and opens the app on use ----
await app.close()
await sleep(500)
// The rename moved the Linux install folder: an entry pointing at the old
// program is fixed the next time the app starts.
const rightCommand = written.mcpServers.rodrigotion.command
writeFileSync(claudeConfig, JSON.stringify({ ...written, mcpServers: { ...written.mcpServers, rodrigotion: { ...written.mcpServers.rodrigotion, command: '/opt/Rodrigotion/rodrigotion' } } }))
if (JSON.parse(readFileSync(infoFile, 'utf8')).port !== null) fail('port not cleared on quit')
const offline = (await rpc('tools/list', {})).result.tools
if (offline.length !== tools.length) fail('tools not listed while closed')
console.log('tools listed while the app is closed:', offline.length)
const t0 = Date.now()
const reopened = await call('read_page', { page_id: ids.lesson })
if (reopened.isError || !/Original lesson/.test(reopened.text)) fail('helper did not open the app: ' + reopened.text)
console.log(`helper opened the app and read the lesson in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
bridge.stdin.end()

// Close the app the helper started.
const pid = JSON.parse(readFileSync(infoFile, 'utf8')).pid
try {
  process.kill(pid)
} catch {
  /* already gone */
}
await sleep(500)
{
  const { app: again } = await launchApp()
  await sleep(1500)
  const repaired = JSON.parse(readFileSync(claudeConfig, 'utf8'))
  await again.close()
  if (repaired.mcpServers.rodrigotion.command !== rightCommand || !repaired.mcpServers.other) fail('old program path in Claude settings was not fixed')
  console.log('old program path in Claude settings fixed on start')
}
console.log('claude connector smoke test passed; screenshots in', shots)
process.exit(0)
