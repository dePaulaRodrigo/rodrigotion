// Importing pages from files: Markdown, HTML, CSV, PDF, or a Notion export .zip.
//
// The core does the file work: unpacks zips, works out titles and which page
// goes inside which (Notion puts a page's sub-pages in a folder named after it),
// and copies images and audio into files/, rewriting their links. Turning the
// text into editor blocks happens in the window, where the editor lives.

import { unzipSync } from 'fflate'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { unzipFileToAsync } from './unzip'
import type { ImportedDoc } from '@shared/types'
import type { StoredFile } from './files'

export const IMPORTABLE = ['md', 'markdown', 'html', 'htm', 'csv', 'pdf', 'zip']
const DOC_KINDS: Record<string, ImportedDoc['kind']> = {
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  csv: 'csv',
  pdf: 'pdf'
}
const MEDIA = /\.(png|jpe?g|gif|webp|bmp|avif|svg|mp3|m4a|ogg|oga|wav|flac|aac|opus|pdf|docx?|xlsx?|pptx?|txt|zip)$/i

export interface SourceFile {
  /** Path inside the zip, or the file name for a single file. Uses "/" separators. */
  path: string
  /** The bytes, or `read` to fetch them only when needed (files on disk). */
  data?: Uint8Array
  read?: () => Uint8Array
}

/** A source file's bytes (read from disk at this moment if it's a lazy one). */
export function bytesOf(f: SourceFile): Uint8Array {
  return f.data ?? f.read?.() ?? new Uint8Array(0)
}

/**
 * Every file under `root`, named "<prefix>/<path inside>", read only when
 * needed. A .zip inside is unpacked next to itself first (into "<name>/").
 */
export function filesInFolder(root: string, prefix: string): SourceFile[] {
  const out: SourceFile[] = []
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(full, path)
      else if (entry.isFile()) out.push({ path, read: () => new Uint8Array(readFileSync(full)) })
    }
  }
  walk(root, prefix)
  return out
}

/**
 * Unpacks a .zip on disk into `dest` and lists its files (lazily read). Zips
 * inside it (Notion splits big exports into "Part-1.zip"…) are unpacked too.
 */
export async function filesInZip(
  zipPath: string,
  dest: string,
  depth = 0,
  onProgress?: (done: number, total: number) => void
): Promise<SourceFile[]> {
  await unzipFileToAsync(zipPath, dest, undefined, onProgress)
  const out: SourceFile[] = []
  for (const f of filesInFolder(dest, '')) {
    if (/\.zip$/i.test(f.path) && depth < 2) {
      const inner = join(dest, ...f.path.split('/'))
      const where = inner.replace(/\.zip$/i, '')
      const innerFiles = await filesInZip(inner, where, depth + 1, onProgress)
      rmSync(inner, { force: true })
      const base = f.path.replace(/\.zip$/i, '')
      out.push(...innerFiles.map((g) => ({ ...g, path: `${base}/${g.path}` })))
    } else out.push(f)
  }
  return out
}

/** "Lesson 12 – Food 1f2e3d...(32 hex).md" → "Lesson 12 – Food". */
export function titleFromFileName(name: string): string {
  const base = basename(name, extname(name))
  // Some exports name files only by an id: no usable title there.
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$|^[0-9a-f]{32}$/i.test(base.trim())) return ''
  return base.replace(/_all$/, "").replace(/\s+[0-9a-f]{32}$/i, '').replace(/\s+[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i, '').trim() || 'Untitled'
}

/** Opens zips (including a zip inside a zip, as Notion sometimes does) into a flat file list. */
export function expandZips(files: SourceFile[], depth = 0): SourceFile[] {
  const out: SourceFile[] = []
  for (const f of files) {
    if (/\.zip$/i.test(f.path) && depth < 2) {
      const entries = unzipSync(bytesOf(f))
      const inner = Object.entries(entries)
        .filter(([p]) => !p.endsWith('/') && !p.startsWith('__MACOSX/'))
        .map(([p, data]) => ({ path: p, data }))
      out.push(...expandZips(inner, depth + 1))
    } else out.push(f)
  }
  return out
}

/**
 * Turns a set of files into documents to import, with images stored and
 * sub-pages pointing at their parent.
 *
 * `extra` finds files outside `files` (for a single .md picked from disk, the
 * images next to it); `store` copies a file into the app.
 */
export function prepareImport(
  files: SourceFile[],
  store: (name: string, data: Uint8Array) => StoredFile,
  extra: (path: string) => Uint8Array | null = () => null
): ImportedDoc[] {
  const steps = prepareSteps(files, store, extra)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/**
 * The same, pausing every few milliseconds so the app keeps answering the
 * system while a big export is read (otherwise Ubuntu shows "not responding").
 */
export async function prepareImportAsync(
  files: SourceFile[],
  store: (name: string, data: Uint8Array) => StoredFile,
  extra: (path: string) => Uint8Array | null = () => null,
  onProgress?: (done: number, total: number) => void
): Promise<ImportedDoc[]> {
  const steps = prepareSteps(files, store, extra)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
    if (r.value) onProgress?.(r.value.done, r.value.total)
    await breathe()
  }
}

let lastBreath = 0
/** Gives the app a moment to answer the system, at most every 15 ms. */
export async function breathe(): Promise<void> {
  if (Date.now() - lastBreath < 15) return
  await new Promise((resolve) => setImmediate(resolve))
  lastBreath = Date.now()
}

function* prepareSteps(
  files: SourceFile[],
  store: (name: string, data: Uint8Array) => StoredFile,
  extra: (path: string) => Uint8Array | null
): Generator<{ done: number; total: number } | void, ImportedDoc[]> {
  const all = expandZips(files)
  const byPath = new Map(all.map((f) => [normalize(f.path).replace(/\\/g, '/'), f]))
  // (Files in Notion's "attachments" folder belong to pages; they aren't pages.)
  const docs = all.filter((f) => DOC_KINDS[extname(f.path).slice(1).toLowerCase()] && !/(^|\/)attachments\//.test(f.path))

  // A document "A/B.md" goes inside "A.md" (Notion's layout for sub-pages).
  const keyOf = (p: string): string => p.slice(0, p.length - extname(p).length)
  // (A Notion database's full CSV is "X_all.csv"; its row pages are in the folder "X".)
  const keys = new Set(docs.flatMap((d) => [keyOf(d.path), keyOf(d.path).replace(/_all$/, '')]))
  // Newer Notion exports name the folder "X" while the file is "X <32-character id>":
  // match a folder to the one document of the same name (and place) with an id.
  const withoutId = new Map<string, string | null>()
  const alias = (bare: string, k: string): void => {
    withoutId.set(bare, withoutId.has(bare) && withoutId.get(bare) !== k ? null : k)
  }
  // When two things in one place share a name, Notion tells their folders apart
  // with a short code: "X abcd-wxyz" (the id's first and last four characters).
  const shortFolders = new Map<string, string>()
  const sameName = new Map<string, Set<string>>()
  for (const k of keys) {
    const m = k.match(/^(.*) ([0-9a-f]{32})$/i)
    if (!m) continue
    const [, bare, id] = m
    alias(bare, k)
    sameName.set(bare, (sameName.get(bare) ?? new Set()).add(k))
    shortFolders.set(`${bare} ${id.slice(0, 4).toLowerCase()}-${id.slice(-4).toLowerCase()}`, k)
    // A database without a name: its CSV is "Untitled Database <id>" but its
    // folder of row pages is just "Untitled".
    if (/(^|\/)Untitled Database$/.test(bare)) {
      alias(bare.replace(/Untitled Database$/, 'Untitled'), k)
      // …and when it has same-named neighbours, "Untitled abcd-wxyz".
      shortFolders.set(`${bare.replace(/Untitled Database$/, 'Untitled')} ${id.slice(0, 4).toLowerCase()}-${id.slice(-4).toLowerCase()}`, k)
    }
  }
  // Which folders exist: a plain "X" folder belongs to the one "X" whose coded
  // folder isn't there.
  const folders = new Set<string>()
  for (const f of all) {
    for (let d = dirname(normalize(f.path).replace(/\\/g, '/')); d !== '.' && d !== '/' && !folders.has(d); d = dirname(d)) folders.add(d)
  }
  for (const [bare, ks] of sameName) {
    if (ks.size < 2 || withoutId.get(bare) !== null) continue
    const left = [...ks].filter((k) => ![...shortFolders].some(([folder, owner]) => owner === k && folders.has(folder)))
    if (left.length === 1) withoutId.set(bare, left[0])
  }
  /** Folders with no page of their own (made into plain pages named after them). */
  const missing = new Set<string>()
  const parentOf = (dir: string): string | null => {
    if (dir === '.') return null
    if (keys.has(dir)) return dir
    // The folder's own parent may also be a folder without its id.
    const up = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '.'
    const upKey = up === '.' ? null : parentOf(up)
    const name = dir.slice(dir.lastIndexOf('/') + 1)
    const where = (n: string): string => (upKey ? `${upKey}/${n}` : n)
    const candidate =
      withoutId.get(where(name)) ?? withoutId.get(dir) ?? shortFolders.get(where(name)) ?? shortFolders.get(dir)
    if (candidate) return candidate
    // Nothing in the export is this folder's page (e.g. a database whose own
    // page wasn't exported, or the export's outer folder): hold its pages in a
    // plain page named after it, instead of scattering them.
    const own = upKey ? `${upKey}/${name}` : name
    missing.add(own)
    return own
  }
  const stored = new Map<string, string>()

  const byName = new Map<string, SourceFile>()
  for (const f of all) byName.set(basename(f.path).toLowerCase(), f)

  const resolveMedia = (docPath: string, link: string): string | null => {
    // Notion's newer exports write "attachment:<id>:<file name>"; look the file up by name.
    const attachment = link.match(/^attachment:[^:]*:(.+)$/)
    if (attachment) {
      let name = attachment[1]
      try {
        name = decodeURIComponent(name)
      } catch {
        /* keep as is */
      }
      const f = byName.get(basename(name).toLowerCase())
      if (!f || !MEDIA.test(f.path)) return null
      try {
        return store(basename(f.path), bytesOf(f)).url
      } catch {
        return null
      }
    }
    if (/^(https?:|data:|mailto:|#|rodrigotion-file:)/i.test(link)) return null
    let rel: string
    try {
      rel = decodeURIComponent(link.split(/[?#]/)[0])
    } catch {
      rel = link
    }
    if (!MEDIA.test(rel)) return null
    const path = normalize(join(dirname(docPath), rel)).replace(/\\/g, '/')
    if (stored.has(path)) return stored.get(path)!
    const found = byPath.get(path)
    const data = found ? bytesOf(found) : extra(path)
    if (!data || data.byteLength === 0) return null
    try {
      const url = store(basename(path), data).url
      stored.set(path, url)
      return url
    } catch {
      return null // e.g. a video file: keep the original link
    }
  }

  const convert = (d: SourceFile): ImportedDoc => {
      const kind = DOC_KINDS[extname(d.path).slice(1).toLowerCase()]
      const doc: ImportedDoc = {
        key: keyOf(d.path),
        parentKey: parentOf(dirname(d.path)),
        title: titleFromFileName(d.path) || 'Untitled',
        kind
      }
      const raw = bytesOf(d)
      if (kind === 'pdf') doc.data = raw
      else {
        let text = new TextDecoder().decode(raw).replace(/^﻿/, '')
        if (kind === 'html') {
          // Notion repeats ~16 KB of its own styles in every page: not content.
          text = text.replace(/<style[\s\S]*?<\/style>/gi, '')
          text = text.replace(/(src|href)=("([^"]*)"|'([^']*)')/gi, (all, attr: string, _q, a?: string, b?: string) => {
            const url = resolveMedia(d.path, a ?? b ?? '')
            return url ? `${attr}="${url}"` : all
          })
        } else if (kind === 'markdown') {
          // Notion shortens long file names, which can cut a title's "(…)" in
          // half: a link address with an unclosed "(" isn't a link in Markdown.
          // Written as %28 it is (and still names the same file).
          text = text.replace(/\]\(([^\s<>()]*\([^\s<>()]*\.[a-z0-9]{1,5})\)/gi, (_all, dest: string) => `](${dest.replace(/\(/g, '%28')})`)
          text = text.replace(/(!?\[[^\]]*\]\()(<[^>]+>|[^)\s]+)((?:\s+"[^"]*")?\))/g, (all, open: string, link: string, close: string) => {
            const url = resolveMedia(d.path, link.replace(/^<|>$/g, ''))
            return url ? `${open}${url}${close}` : all
          })
        }
        doc.text = text
      }
      return doc
    }
  const out: ImportedDoc[] = []
  for (const d of docs) {
    out.push(convert(d))
    yield { done: out.length, total: docs.length } // a pause point for the async version
  }
  // Pages for the folders that had none (parents first, so work out each one's
  // own parent before listing them).
  const holders: ImportedDoc[] = []
  const seen = new Set<string>()
  for (let added = true; added; ) {
    added = false
    for (const key of [...missing]) {
      if (seen.has(key)) continue
      seen.add(key)
      added = true
      const up = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '.'
      const name = key.slice(key.lastIndexOf('/') + 1)
      holders.push({
        key,
        parentKey: up === '.' ? null : parentOf(up),
        // Notion's export folder is called "Export-<id>" (unzipped: "<id>_Export-<id>").
        title: /(^|_)Export-[0-9a-f-]{8,}(-Part-\d+)?$/i.test(name)
          ? 'Notion import'
          : (titleFromFileName(name) || 'Untitled').replace(/ [0-9a-f]{4}-[0-9a-f]{4}$/i, ''), // Notion's "X abcd-wxyz" code
        kind: 'markdown',
        text: ''
      })
    }
  }
  // A folder holding only another folder (an unzipped export: "<id>_Export-<id>/
  // Export-<id>/…") needs one page, not two: drop the outer one.
  let docsOut = [...holders, ...out]
  for (;;) {
    const tops = holders.filter((h) => h.parentKey === null && docsOut.includes(h))
    const lone = tops.find((h) => {
      const kids = docsOut.filter((d) => d.parentKey === h.key)
      return kids.length === 1 && holders.includes(kids[0])
    })
    if (!lone) break
    const kid = docsOut.find((d) => d.parentKey === lone.key)!
    kid.parentKey = null
    if (lone.title === 'Notion import') kid.title = 'Notion import'
    docsOut = docsOut.filter((d) => d !== lone)
  }
  return docsOut.sort((a, b) => a.key.split('/').length - b.key.split('/').length)
}
