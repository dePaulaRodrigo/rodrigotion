// Whole-workspace export and restore: one .zip to keep somewhere safe (a
// pendrive, Google Drive), and a way to bring it back.
//
// The zip holds what a backup holds (workspace.db, files/, settings.json) plus
// pages/: every page as a Markdown file in the sidebar's folder shape, so the
// notes stay readable even without the app. README.txt says what's what.
//
// Restoring happens in two steps because the database is open while the app
// runs: stageRestore unpacks the zip into <data>/.restore-pending, the app
// restarts, and applyPendingRestore (before the workspace opens) moves the
// current data into backups/before-restore/<time>/ and the export into place.

import { backup } from 'node:sqlite'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { PropertyDef, PropertyValue } from '@shared/types'
import type { Workspace } from './workspace'
import { blocksToMarkdown, parseBlocks, type Names } from './claude/markdown'
import { iconText } from '@shared/icon'

export interface ExportResult {
  path: string
  pages: number
  files: number
  bytes: number
}

const PENDING = '.restore-pending'

const README = `Rubicon — whole-workspace export

workspace.db   all pages, databases, history and the usage log
files/         pictures and audio used in the pages
settings.json  the app's options
pages/         every page as a Markdown (.md) file, readable in any text
               editor, arranged like the sidebar (for reading only)

To bring it back: in Rubicon, click the name at the top of the sidebar and
choose "Restore from an export…", then pick this .zip. What is in the app
right now is kept in the data folder under backups/before-restore/.
`

/** Writes the whole workspace to `target` (a .zip). */
export async function exportWorkspace(ws: Workspace, target: string): Promise<ExportResult> {
  // The zip format used here stops at 4 GB; say so up front, not halfway.
  let total = 0
  for (const full of walk(join(ws.dataDir, 'files'))) total += statSync(full).size
  if (total > 3.8 * 1024 ** 3) {
    throw new Error('The pictures and audio are too big for one export file (over 4 GB). Copy the data folder instead (menu → Open data folder).')
  }
  const work = mkdtempSync(join(tmpdir(), 'rubicon-export-'))
  const partial = `${target}.partial`
  let fd = -1
  try {
    // A consistent copy of the database, taken while the app keeps running.
    const dbCopy = join(work, 'workspace.db')
    await backup(ws.db, dbCopy)

    fd = openSync(partial, 'w')
    let bytes = 0
    let failure: Error | null = null
    let finished = false
    const zip = new Zip((err, chunk, final) => {
      if (err) failure = err
      else {
        writeSync(fd, chunk)
        bytes += chunk.length
      }
      if (final) finished = true
    })
    const add = (name: string, data: Uint8Array, squeeze: boolean): void => {
      const entry = squeeze ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name)
      zip.add(entry)
      entry.push(data, true)
      if (failure) throw failure
    }
    const text = (s: string): Uint8Array => new TextEncoder().encode(s)

    add('README.txt', text(README), true)
    add('workspace.db', new Uint8Array(readFileSync(dbCopy)), true)
    const settings = join(ws.dataDir, 'settings.json')
    if (existsSync(settings)) add('settings.json', new Uint8Array(readFileSync(settings)), true)

    // Pictures and audio are already compressed: stored as they are (faster).
    let fileCount = 0
    const filesDir = join(ws.dataDir, 'files')
    for (const full of walk(filesDir)) {
      const rel = relative(filesDir, full).split(sep).join('/')
      add(`files/${rel}`, new Uint8Array(readFileSync(full)), false)
      fileCount++
    }

    const pages = readablePages(ws)
    for (const p of pages) add(p.path, text(p.text), true)

    zip.end()
    if (failure) throw failure
    if (!finished) throw new Error('The export did not finish.')
    closeSync(fd)
    fd = -1
    renameSync(partial, target)
    return { path: target, pages: pages.length, files: fileCount, bytes }
  } finally {
    if (fd !== -1) closeSync(fd)
    rmSync(partial, { force: true })
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Unpacks an export into <data>/.restore-pending (only workspace.db,
 * settings.json and files/). Throws, leaving nothing behind, if the zip isn't
 * a Rubicon export. The app must restart for it to take effect.
 */
export function stageRestore(dataDir: string, zipPath: string): void {
  const pending = join(dataDir, PENDING)
  rmSync(pending, { recursive: true, force: true })
  mkdirSync(pending, { recursive: true })
  try {
    let failure: Error | null = null
    const open: Set<number> = new Set()
    const unzip = new Unzip((file) => {
      const name = file.name
      // Only our own parts, and never a path that climbs out of the folder.
      const wanted = name === 'workspace.db' || name === 'settings.json' || (name.startsWith('files/') && !name.endsWith('/'))
      const safe = !name.split('/').some((part) => part === '..' || part === '') && !name.includes('\\') && !name.startsWith('/')
      if (!wanted || !safe) return
      const out = join(pending, ...name.split('/'))
      mkdirSync(dirname(out), { recursive: true })
      const fd = openSync(out, 'w')
      open.add(fd)
      file.ondata = (err, chunk, final) => {
        if (err) failure = err
        else writeSync(fd, chunk)
        if (final || err) {
          closeSync(fd)
          open.delete(fd)
        }
      }
      file.start()
    })
    unzip.register(UnzipInflate)

    const fd = openSync(zipPath, 'r')
    try {
      const buf = Buffer.alloc(1 << 20)
      for (;;) {
        const n = readSync(fd, buf, 0, buf.length, null)
        if (n === 0) break
        unzip.push(new Uint8Array(buf.subarray(0, n)), false)
        if (failure) throw failure
      }
      unzip.push(new Uint8Array(0), true)
      if (failure) throw failure
    } finally {
      closeSync(fd)
      for (const f of open) closeSync(f)
    }
    if (!existsSync(join(pending, 'workspace.db'))) {
      throw new Error("This file isn't a Rubicon export (it has no workspace.db inside).")
    }
  } catch (err) {
    rmSync(pending, { recursive: true, force: true })
    throw err
  }
}

/**
 * If a restore is waiting, puts it in place: the current data moves to
 * backups/before-restore/<time>/ first. Returns that folder, or null.
 * Call before the workspace is opened.
 */
export function applyPendingRestore(dataDir: string, now = Date.now()): string | null {
  const pending = join(dataDir, PENDING)
  if (!existsSync(join(pending, 'workspace.db'))) {
    rmSync(pending, { recursive: true, force: true })
    return null
  }
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const keep = join(dataDir, 'backups', 'before-restore', stamp)
  mkdirSync(keep, { recursive: true })
  for (const name of ['workspace.db', 'workspace.db-wal', 'workspace.db-shm', 'files', 'settings.json']) {
    const from = join(dataDir, name)
    if (existsSync(from)) renameSync(from, join(keep, name))
  }
  for (const name of ['workspace.db', 'files', 'settings.json']) {
    const from = join(pending, name)
    if (existsSync(from)) renameSync(from, join(dataDir, name))
  }
  rmSync(pending, { recursive: true, force: true })
  return keep
}

/** Is a restore waiting for the next start? */
export function restorePending(dataDir: string): boolean {
  return existsSync(join(dataDir, PENDING, 'workspace.db'))
}

// ---- readable copy ---------------------------------------------------------

interface Row {
  id: string
  parent_id: string | null
  title: string
  icon: string | null
  content: string | null
  database_id: string | null
}

/** Every page (not in the trash, not a template) as pages/<path>.md. */
function readablePages(ws: Workspace): { path: string; text: string }[] {
  const rows = ws.db
    .prepare('SELECT id, parent_id, title, icon, content, database_id FROM pages WHERE trashed_at IS NULL AND is_template = 0 ORDER BY position')
    .all() as unknown as Row[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  const children = new Map<string | null, Row[]>()
  for (const r of rows) {
    const parent = r.parent_id && byId.has(r.parent_id) ? r.parent_id : null
    children.set(parent, [...(children.get(parent) ?? []), r])
  }
  const names: Names = {
    page: (id) => {
      const p = byId.get(id)
      return p ? p.title || 'Untitled' : null
    },
    database: (id) => {
      const d = ws.databases.find(id)
      return d ? ws.databases.displayTitle(d) || 'Untitled database' : null
    }
  }

  const out: { path: string; text: string }[] = []
  const visit = (parent: string | null, folder: string): void => {
    const used = new Set<string>()
    for (const r of children.get(parent) ?? []) {
      let base = safeName(r.title || 'Untitled')
      for (let n = 2; used.has(base.toLowerCase()); n++) base = `${safeName(r.title || 'Untitled')} (${n})`
      used.add(base.toLowerCase())
      const icon = r.icon ? iconText(r.icon) : ''
      const lines = [`# ${icon ? icon + ' ' : ''}${r.title || 'Untitled'}`, '']
      if (r.database_id) {
        const props = rowProps(ws, r.database_id, r.id, names)
        if (props.length) lines.push(...props, '')
      }
      lines.push(blocksToMarkdown(parseBlocks(r.content), names))
      out.push({ path: `pages/${folder}${base}.md`, text: lines.join('\n').trimEnd() + '\n' })
      if (children.has(r.id)) visit(r.id, `${folder}${base}/`)
    }
  }
  visit(null, '')
  return out
}

function rowProps(ws: Workspace, databaseId: string, pageId: string, names: Names): string[] {
  const d = ws.databases.find(databaseId)
  const row = ws.getRow(pageId)
  if (!d || !row) return []
  const lines: string[] = []
  for (const prop of d.properties) {
    if (prop.type === 'title') continue
    const v = prop.id in row.row.computed ? row.row.computed[prop.id] : row.row.props[prop.id]
    const shown = show(prop, v ?? null, names)
    if (shown) lines.push(`- **${prop.name}:** ${shown}`)
  }
  return lines
}

function show(prop: PropertyDef, v: PropertyValue, names: Names): string {
  if (v === null || v === undefined || v === '') return ''
  if (prop.options) {
    const name = (id: string): string => prop.options!.find((o) => o.id === id)?.name ?? id
    return Array.isArray(v) ? v.map(name).join(', ') : name(String(v))
  }
  if (prop.type === 'relation' && Array.isArray(v)) return v.map((id) => names.page(id) ?? id).join(', ')
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if ((prop.type === 'createdTime' || prop.type === 'editedTime') && typeof v === 'number') return new Date(v).toISOString().slice(0, 16).replace('T', ' ')
  if (prop.type === 'calculation' && typeof v === 'number' && prop.numberFormat !== 'plain') return `${Math.round(v * 100)}%`
  return Array.isArray(v) ? v.join(', ') : String(v)
}

/** A title made safe as a file name on Linux and Windows. */
function safeName(title: string): string {
  const s = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return (s || 'Untitled').slice(0, 80)
}

function* walk(dir: string): Generator<string> {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(full)
    else if (entry.isFile()) yield full
  }
}
