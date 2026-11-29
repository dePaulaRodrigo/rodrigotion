// The main process: opens the workspace, creates the window and answers the
// window's requests. All real work happens in the core (src/core).

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, session, shell } from 'electron'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve as resolvePath, sep } from 'node:path'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { API_METHODS, type ApiMethod, type RodrigotionApi } from '@shared/api'
import { Workspace } from '@core/workspace'
import { FILE_SCHEME } from '@core/files'
import { IMPORTABLE, filesInFolder, filesInZip, type SourceFile } from '@core/importer'
import { applyPendingRestore, exportWorkspace, stageRestore } from '@core/exporter'
import { Connector } from './connector'
import { WebServer } from './webServer'
import { ZOOM_STEPS, type BrowserAccess, type Page } from '@shared/types'

const DEV = !app.isPackaged
const MAINTENANCE_EVERY = 6 * 60 * 60 * 1000

/**
 * Where the data folder lives. ~/Rodrigotion for the installed app (the app's
 * first name; kept so existing data stays where it is), a separate
 * ~/Rodrigotion-dev while developing so experiments never touch real data.
 * RODRIGOTION_DATA_DIR overrides both.
 */
function dataDir(): string {
  if (process.env.RODRIGOTION_DATA_DIR) return process.env.RODRIGOTION_DATA_DIR
  return join(homedir(), DEV ? 'Rodrigotion-dev' : 'Rodrigotion')
}

let workspace: Workspace | null = null
let mainWindow: BrowserWindow | null = null
let connector: Connector | null = null
let web: WebServer | null = null
const startedAt = Date.now()

function ws(): Workspace {
  if (!workspace) throw new Error('The workspace is not open.')
  return workspace
}

/** Tells the window how far an import's reading has got (a few times a second). */
function importProgress(stage: 'unpacking' | 'reading'): (done: number, total: number) => void {
  let last = 0
  return (done, total) => {
    const t = Date.now()
    if (t - last < 250 && done < total) return
    last = t
    mainWindow?.webContents.send('import-progress', { stage, done, total })
  }
}

/** What the window is allowed to ask for. Each entry calls the core. */
const handlers: { [K in ApiMethod]: (...args: Parameters<RodrigotionApi[K]>) => unknown } = {
  appInfo: () => ({ version: app.getVersion(), dataDir: ws().dataDir, dev: DEV }),
  listTree: () => ws().listTree(),
  getPage: (id) => ws().getPage(id),
  createPage: (parentId, title) => ws().createPage(parentId, title ?? ''),
  updatePage: (id, update) => ws().updatePage(id, update),
  savePageContent: (id, json) => ws().savePageContent(id, json),
  search: (query) => ws().search(query),
  listHistory: (pageId) => ws().listHistory(pageId),
  getHistoryVersion: (entryId) => ws().getHistoryVersion(entryId),
  restoreHistory: (entryId) => ws().restoreHistory(entryId),
  endEditingSession: (pageId) => ws().endEditingSession(pageId),
  uploadFile: (name, data, pageId) => {
    const file = ws().storeFile(String(name), new Uint8Array(data), pageId ?? null)
    return { url: file.url, kind: file.kind }
  },
  movePage: (id, parentId, beforeId) => ws().movePage(id, parentId, beforeId),
  setFavorite: (id, favorite) => ws().setFavorite(id, favorite),
  trashPage: (id) => ws().trashPage(id),
  listTrash: () => ws().listTrash(),
  restorePage: (id) => ws().restorePage(id),
  deleteForever: (id) => ws().deleteForever(id),
  emptyTrash: () => {
    const count = ws().emptyTrash()
    // Their pictures go just after, in the background, pausing as it goes.
    void ws()
      .removeUnusedFilesAsync()
      .catch((err) => console.error('Clean-up of unused files failed:', err))
    return count
  },
  logEvent: (type, pageId, data) => ws().logEvent(type, pageId ?? null, data ?? null),
  getSettings: () => ws().settings,
  listDatabases: () => ws().listDatabases(),
  databaseForPage: (pageId) => ws().databaseForPage(pageId),
  queryDatabase: (databaseId, viewId) => ws().queryDatabase(databaseId, viewId),
  createDatabase: (parentId, inline, title) => ws().createDatabase(parentId, inline, title),
  updateDatabase: (databaseId, patch) => ws().updateDatabase(databaseId, patch),
  addProperty: (databaseId, type, name, extra) => ws().addProperty(databaseId, type, name, extra ?? {}),
  updateProperty: (databaseId, propertyId, patch) => ws().updateProperty(databaseId, propertyId, patch),
  deleteProperty: (databaseId, propertyId) => ws().deleteProperty(databaseId, propertyId),
  addOption: (databaseId, propertyId, name) => ws().addOption(databaseId, propertyId, name),
  createRow: (databaseId, init) => ws().createRow(databaseId, init ?? {}),
  createTemplate: (databaseId) => ws().createTemplate(databaseId),
  setRowProp: (rowId, propertyId, value) => ws().setRowProp(rowId, propertyId, value),
  setAppearance: (patch) => {
    const settings = ws().setAppearance(patch)
    nativeTheme.themeSource = settings.appearance.theme
    return settings
  },
  listBackups: () => ws().backups.list(),
  backupNow: () => ws().backups.manual(),
  exportWorkspace: async () => {
    if (!mainWindow) return null
    const day = new Date().toISOString().slice(0, 10)
    // Tests give the file in RODRIGOTION_EXPORT_FILE instead of using the dialog.
    const testFile = process.env.RODRIGOTION_EXPORT_FILE
    const result = testFile
      ? { canceled: false, filePath: testFile }
      : await dialog.showSaveDialog(mainWindow, {
          title: 'Export the whole workspace',
          defaultPath: join(app.getPath('documents'), `Rubicon backup ${day}.zip`),
          filters: [{ name: 'Zip file', extensions: ['zip'] }]
        })
    if (result.canceled || !result.filePath) return null
    const target = result.filePath.toLowerCase().endsWith('.zip') ? result.filePath : `${result.filePath}.zip`
    const done = await exportWorkspace(ws(), target)
    ws().logEvent('workspace_export', null, { pages: done.pages, files: done.files, bytes: done.bytes })
    return done
  },
  restoreWorkspace: async () => {
    if (!mainWindow) return false
    const testFile = process.env.RODRIGOTION_RESTORE_FILE
    const picked = testFile
      ? { canceled: false, filePaths: [testFile] }
      : await dialog.showOpenDialog(mainWindow, {
          title: 'Restore from an export',
          properties: ['openFile'],
          filters: [{ name: 'Rubicon export', extensions: ['zip'] }]
        })
    if (picked.canceled || !picked.filePaths[0]) return false
    if (!testFile) {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        buttons: ['Restore and restart', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Restore from an export',
        message: `Replace everything in Rubicon with ${basename(picked.filePaths[0])}?`,
        detail: 'Rubicon restarts to do it. What is in it now is kept in the data folder, under backups/before-restore, so this can be undone.'
      })
      if (answer.response !== 0) return false
    }
    await stageRestore(ws().dataDir, picked.filePaths[0])
    // Restart after this answer reaches the window; the swap happens on start.
    setTimeout(() => {
      if (!process.env.RODRIGOTION_NO_RELAUNCH) app.relaunch()
      app.quit()
    }, 200)
    return true
  },
  openDataFolder: async () => {
    await shell.openPath(ws().dataDir)
  },
  pickImportFiles: async () => {
    if (!mainWindow) return []
    // Tests list the files in RODRIGOTION_IMPORT_FILES instead of using the dialog.
    const testFiles = process.env.RODRIGOTION_IMPORT_FILES?.split('|').filter(Boolean)
    const result = testFiles
      ? { canceled: false, filePaths: testFiles }
      : await dialog.showOpenDialog(mainWindow, {
      title: 'Import pages',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Pages (Markdown, HTML, CSV, PDF, Notion .zip)', extensions: IMPORTABLE },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled) return []
    // A zip is unpacked to a folder on disk first and each file read only when
    // needed: a Notion export can be 600 MB+, too much to hold in memory twice.
    const scratch = join(ws().dataDir, '.import-tmp')
    rmSync(scratch, { recursive: true, force: true })
    const files: SourceFile[] = []
    for (const [i, p] of result.filePaths.entries()) {
      if (/\.zip$/i.test(p)) files.push(...(await filesInZip(p, join(scratch, String(i)), 0, importProgress('unpacking'))))
      else files.push({ path: basename(p), read: () => new Uint8Array(readFileSync(p)) })
    }
    // Images next to a picked .md/.html file (e.g. Notion's "Page/" folder) are found on disk,
    // but only inside the folder the file was picked from.
    const folder = dirname(result.filePaths[0])
    const extra = (rel: string): Uint8Array | null => {
      const full = resolvePath(folder, rel)
      if (!full.startsWith(folder + sep) || !existsSync(full) || !statSync(full).isFile()) return null
      return new Uint8Array(readFileSync(full))
    }
    try {
      return await ws().prepareImportAsync(files, extra, importProgress('reading'))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  },
  pickFolder: async () => {
    if (!mainWindow) return null
    if (process.env.RODRIGOTION_PDF_DIR) return process.env.RODRIGOTION_PDF_DIR
    const r = await dialog.showOpenDialog(mainWindow, { title: 'Save the PDFs in…', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  getRow: (pageId) => ws().getRow(pageId),
  setClaudeAccess: (pageId, access) => ws().setClaudeAccess(pageId, access),
  claudeAccessOf: (pageId) => ws().claudeAccessOf(pageId),
  claudeStatus: () => conn().status(),
  setClaudeSettings: async (patch) => {
    ws().setClaudeSettings(patch)
    if (patch.enabled !== undefined) await conn().setEnabled(patch.enabled)
    return conn().status()
  },
  installInClaude: () => conn().installInClaude(),
  zoom: (step) => changeZoom(step),
  setDatabaseInline: (databaseId, inline) => ws().setDatabaseInline(databaseId, !!inline),
  browserAccess: () => browserAccess(),
  setBrowserAccess: (enabled) => setBrowserAccess(!!enabled),
  openInBrowser: async () => {
    const access = await setBrowserAccess(true)
    if (access.url) await shell.openExternal(access.url)
    ws().logEvent('browser_open')
    return access
  },
  usageStats: (periodDays) => ws().usageStats(Number(periodDays)),
  setStatsRecording: (on) => ws().setStatsRecording(!!on),
  clearStats: () => ws().clearStats(),
  pickImportFolder: async () => {
    if (!mainWindow) return []
    const testFolder = process.env.RODRIGOTION_IMPORT_FOLDER
    const result = testFolder
      ? { canceled: false, filePaths: [testFolder] }
      : await dialog.showOpenDialog(mainWindow, { title: 'Import a folder (an unzipped Notion export)', properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths[0]) return []
    const root = result.filePaths[0]
    // Every file in the folder, named by its path starting with the folder's own
    // name (the import then lands in one page named after the folder), each
    // read only when needed.
    return ws().prepareImportAsync(filesInFolder(root, basename(root)), undefined, importProgress('reading'))
  },
  importFiles: (files) => {
    if (!Array.isArray(files)) throw new Error('Nothing to import.')
    // Names may carry folders (a folder picked in a browser tab); never leading "../".
    const clean = (n: string): string => n.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.' && s !== '..').join('/') || 'file'
    return ws().prepareImport(files.map((f) => ({ path: clean(String(f.name)), data: new Uint8Array(f.data) })))
  },
  claudeActivity: (limit) => ws().claudeActivity(Math.min(Math.max(Number(limit) || 100, 1), 1000)),
  exportPdf: async (pageId, variant, folder) => {
    const page = ws().getPage(pageId)
    if (!page || !mainWindow) throw new Error('Page not found.')
    const pdfSettings = ws().settings.pdf
    const title = page.title.trim() || 'Untitled'
    const version = new Date(page.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    const small = 'font-family: sans-serif; font-size: 8px; color: #888; width: 100%; padding: 0 15mm;'
    const pdf = await mainWindow.webContents.printToPDF({
      pageSize: pdfSettings.pageSize,
      printBackground: true,
      margins: { top: 0.75, bottom: 0.75, left: 0.6, right: 0.6 },
      displayHeaderFooter: true,
      headerTemplate: `<div style="${small} display:flex; justify-content:space-between;"><span>${escapeHtml(pdfSettings.headerText)}</span><span>${escapeHtml(title)}${variant === 'teacher' ? ' · teacher' : ''}</span></div>`,
      footerTemplate: `<div style="${small} display:flex; justify-content:space-between;"><span>Version of ${version}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
    })
    // Tests set RODRIGOTION_PDF_DIR to save without the dialog.
    if (process.env.RODRIGOTION_PDF_DIR && !folder) {
      const out = join(process.env.RODRIGOTION_PDF_DIR, `${variant}.pdf`)
      writeFileSync(out, pdf)
      return out
    }
    const safe = title.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120)
    if (folder) {
      let out = join(folder, `${safe}${variant === 'teacher' ? ' (teacher)' : ''}.pdf`)
      for (let n = 2; existsSync(out); n++) out = join(folder, `${safe}${variant === 'teacher' ? ' (teacher)' : ''} ${n}.pdf`)
      writeFileSync(out, pdf)
      ws().logEvent('pdf_export', pageId, { variant, bytes: pdf.length, batch: true })
      return out
    }
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save PDF',
      defaultPath: join(app.getPath('documents'), `${safe}${variant === 'teacher' ? ' (teacher)' : ''}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, pdf)
    ws().logEvent('pdf_export', pageId, { variant, bytes: pdf.length })
    return result.filePath
  }
}

// ---- browser access ---------------------------------------------------------

function browserAccess(): BrowserAccess {
  const on = !!web?.running
  return { enabled: ws().settings.browser.enabled && on, url: on ? web!.openUrl : null, address: on ? `${web!.origin}/` : null }
}

async function setBrowserAccess(enabled: boolean): Promise<BrowserAccess> {
  if (enabled !== ws().settings.browser.enabled) ws().setBrowserEnabled(enabled)
  if (enabled) await startWeb()
  else {
    web?.stop()
    web = null
  }
  return browserAccess()
}

async function startWeb(): Promise<void> {
  if (web?.running) return
  web = new WebServer({
    dataDir: ws().dataDir,
    staticDir: join(__dirname, '../renderer'),
    call: (method, args, clientId) => callApi(method, args, `tab:${clientId}`),
    resolveFile: (name) => workspace?.files.resolve(name) ?? null
  })
  await web.start()
}

/**
 * What a request changed, so the other places showing Rubicon (the window,
 * other tabs) reload it. Same shape as the news of Claude's changes.
 */
function changeOf(method: ApiMethod, args: unknown[], result: unknown): { pageIds: string[]; tree: boolean } | null {
  const id = typeof args[0] === 'string' ? args[0] : null
  const page = (result && typeof result === 'object' && 'id' in result ? (result as Page) : null)?.id
  switch (method) {
    case 'savePageContent':
    case 'setClaudeAccess':
      return { pageIds: id ? [id] : [], tree: false }
    case 'updatePage':
    case 'movePage':
    case 'setFavorite':
    case 'trashPage':
    case 'restorePage':
    case 'deleteForever':
    case 'emptyTrash':
    case 'setRowProp':
      return { pageIds: id ? [id] : [], tree: true }
    case 'restoreHistory':
      return { pageIds: page ? [page] : [], tree: true }
    case 'createPage':
    case 'createDatabase':
    case 'updateDatabase':
    case 'addProperty':
    case 'updateProperty':
    case 'deleteProperty':
    case 'addOption':
    case 'createRow':
    case 'createTemplate':
    case 'setDatabaseInline':
      return { pageIds: [], tree: true }
    default:
      return null
  }
}

/** Tells the window and every tab, except the one that made the change. */
function announce(change: { pageIds: string[]; tree: boolean }, from: string): void {
  if (from !== 'window') mainWindow?.webContents.send('claude-changed', change)
  web?.broadcast('changed', change, from.startsWith('tab:') ? from.slice(4) : undefined)
}

const allowed = new Set<string>(API_METHODS)

/** Runs one request from the window ('window') or a browser tab ('tab:<id>'). */
async function callApi(method: string, args: unknown[], from: string): Promise<unknown> {
  if (!allowed.has(method) || !Array.isArray(args)) throw new Error(`Unknown method: ${method}`)
  const fn = handlers[method as ApiMethod] as (...a: unknown[]) => unknown
  const result = await fn(...args)
  const change = changeOf(method as ApiMethod, args, result)
  if (change) announce(change, from)
  return result
}

/** One step bigger or smaller (or back to 100%); remembered in settings. */
function changeZoom(step: 'in' | 'out' | 'reset'): number {
  const now = ws().settings.appearance.zoom
  let next = 1
  if (step === 'in') next = ZOOM_STEPS.find((z) => z > now + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  if (step === 'out') next = [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001) ?? ZOOM_STEPS[0]
  ws().setAppearance({ zoom: next })
  ws().logEvent('zoom', null, { zoom: next })
  mainWindow?.webContents.setZoomFactor(next)
  mainWindow?.webContents.send('zoom', next)
  return next
}

function conn(): Connector {
  if (!connector) throw new Error('The Claude connector is not running.')
  return connector
}

/** How to start Rubicon from outside (the Claude helper uses it when the app is closed). */
function launchCommand(): { command: string; args: string[] } {
  // An AppImage runs from a temporary folder; APPIMAGE is the file itself.
  // RODRIGOTION_LAUNCH_ARGS: extra arguments, for tests only.
  const extra = process.env.RODRIGOTION_LAUNCH_ARGS?.split(' ').filter(Boolean) ?? []
  if (process.env.APPIMAGE) return { command: process.env.APPIMAGE, args: extra }
  return { command: process.execPath, args: [...(DEV ? [app.getAppPath()] : []), ...extra] }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function registerIpc(): void {
  ipcMain.handle('api', async (event, method: string, args: unknown[]) => {
    // Only our own window may call in, and only methods on the list.
    if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Not allowed.')
    return callApi(method, args, 'window')
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 420,
    show: false,
    title: 'Rubicon',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191919' : '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false // no red underlines
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  // The remembered zoom; and Ctrl +/−/0 and Ctrl + mouse wheel change it (one step at a time).
  mainWindow.webContents.on('did-finish-load', () => mainWindow?.webContents.setZoomFactor(ws().settings.appearance.zoom))
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
    const step = ['=', '+', 'Add'].includes(input.key) ? 'in' : ['-', '_', 'Subtract'].includes(input.key) ? 'out' : input.key === '0' ? 'reset' : null
    if (!step) return
    event.preventDefault()
    changeZoom(step)
  })
  mainWindow.webContents.on('zoom-changed', (_event, direction) => changeZoom(direction === 'in' ? 'in' : 'out'))

  // The window only ever shows our own page. Web links open in the normal browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })

  if (DEV && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

async function runMaintenance(): Promise<void> {
  try {
    await ws().maintenance()
  } catch (err) {
    console.error('Maintenance failed:', err)
  }
}

// rodrigotion-file://file/<name> serves images and audio from the data folder.
// "stream" lets audio players seek; nothing outside files/ can be reached.
protocol.registerSchemesAsPrivileged([
  { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
])

function registerFileProtocol(): void {
  protocol.handle(FILE_SCHEME, async (request) => {
    const url = new URL(request.url)
    const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
    const path = url.hostname === 'file' && workspace ? workspace.files.resolve(name) : null
    if (!path) return new Response('Not found', { status: 404 })
    // net.fetch on a file:// URL handles Range requests, which audio seeking needs.
    // CORS lets the window read the pixels (cropping a picture draws it on a canvas).
    const res = await net.fetch(pathToFileURL(path).toString(), { headers: request.headers })
    const headers = new Headers(res.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  })
}

// Only one copy of the app may run, so two windows never write to the same file.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    let restoredFrom: string | null = null
    try {
      // A restore chosen before the restart goes in before anything opens.
      restoredFrom = applyPendingRestore(dataDir())
      workspace = Workspace.open(dataDir())
      if (restoredFrom) workspace.logEvent('workspace_restore', null, { keptIn: restoredFrom })
    } catch (err) {
      dialog.showErrorBox(
        'Rubicon could not open its data folder',
        `${dataDir()}\n\n${err instanceof Error ? err.message : String(err)}`
      )
      app.quit()
      return
    }
    // light / dark / follow the system; the window's colours follow this.
    nativeTheme.themeSource = ws().settings.appearance.theme
    ws().logEvent('app_open', null, { version: app.getVersion() })
    registerIpc()
    registerFileProtocol()
    // The app's pages load from local files, which send no "Referer". YouTube's
    // player refuses to play without one (error 153), so give embeds one.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*'] },
      (details, callback) => {
        const headers = { ...details.requestHeaders }
        if (!headers.Referer) headers.Referer = 'https://www.youtube-nocookie.com/'
        callback({ requestHeaders: headers })
      }
    )
    createWindow()
    connector = new Connector({
      ws: () => ws(),
      window: () => mainWindow,
      version: app.getVersion(),
      bridgeSource: app.isPackaged
        ? join(process.resourcesPath, 'claude-bridge.cjs')
        : join(app.getAppPath(), 'resources', 'claude-bridge.cjs'),
      launch: launchCommand(),
      onChanged: (change) => web?.broadcast('changed', change)
    })
    if (ws().settings.browser.enabled) startWeb().catch((err) => console.error('Browser access failed to start:', err))
    connector.start().catch((err) => console.error('Claude connector failed to start:', err))
    void runMaintenance()
    setInterval(() => void runMaintenance(), MAINTENANCE_EVERY)
    // A page nobody has typed in for a minute gets its history entry.
    setInterval(() => {
      try {
        workspace?.history.snapshotIdle()
      } catch (err) {
        console.error('History snapshot failed:', err)
      }
    }, 15_000)
  })

  app.on('window-all-closed', () => app.quit())

  app.on('will-quit', () => {
    connector?.stop()
    connector = null
    web?.stop()
    web = null
    if (workspace) {
      workspace.logEvent('app_close', null, { ms: Date.now() - startedAt })
      workspace.close()
      workspace = null
    }
  })
}
