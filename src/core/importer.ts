// Importing pages from files: Markdown, HTML, CSV, PDF, or a Notion export .zip.
//
// The core does the file work: unpacks zips, works out titles and which page
// goes inside which (Notion puts a page's sub-pages in a folder named after it),
// and copies images and audio into files/, rewriting their links. Turning the
// text into editor blocks happens in the window, where the editor lives.

import { unzipSync } from 'fflate'
import { basename, dirname, extname, join, normalize } from 'node:path'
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
  data: Uint8Array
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
      const entries = unzipSync(f.data)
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
  const all = expandZips(files)
  const byPath = new Map(all.map((f) => [normalize(f.path).replace(/\\/g, '/'), f]))
  const docs = all.filter((f) => DOC_KINDS[extname(f.path).slice(1).toLowerCase()])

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
  for (const k of keys) {
    const bare = k.replace(/ [0-9a-f]{32}$/i, '')
    if (bare === k) continue
    alias(bare, k)
    // A database without a name: its CSV is "Untitled Database <id>" but its
    // folder of row pages is just "Untitled".
    if (/(^|\/)Untitled Database$/.test(bare)) alias(bare.replace(/Untitled Database$/, 'Untitled'), k)
  }
  const parentOf = (dir: string): string | null => {
    if (dir === '.') return null
    if (keys.has(dir)) return dir
    // The folder's own parent may also be a folder without its id.
    const up = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '.'
    const upKey = up === '.' ? null : parentOf(up)
    const name = dir.slice(dir.lastIndexOf('/') + 1)
    const candidate = withoutId.get(upKey ? `${upKey}/${name}` : name) ?? withoutId.get(dir)
    return candidate ?? null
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
        return store(basename(f.path), f.data).url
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
    const data = byPath.get(path)?.data ?? extra(path)
    if (!data || data.byteLength === 0) return null
    try {
      const url = store(basename(path), data).url
      stored.set(path, url)
      return url
    } catch {
      return null // e.g. a video file: keep the original link
    }
  }

  return docs
    .map((d): ImportedDoc => {
      const kind = DOC_KINDS[extname(d.path).slice(1).toLowerCase()]
      const doc: ImportedDoc = {
        key: keyOf(d.path),
        parentKey: parentOf(dirname(d.path)),
        title: titleFromFileName(d.path) || 'Untitled',
        kind
      }
      if (kind === 'pdf') doc.data = d.data
      else {
        let text = new TextDecoder().decode(d.data).replace(/^﻿/, '')
        if (kind === 'html') {
          // Notion repeats ~16 KB of its own styles in every page: not content.
          text = text.replace(/<style[\s\S]*?<\/style>/gi, '')
          text = text.replace(/(src|href)=("([^"]*)"|'([^']*)')/gi, (all, attr: string, _q, a?: string, b?: string) => {
            const url = resolveMedia(d.path, a ?? b ?? '')
            return url ? `${attr}="${url}"` : all
          })
        } else if (kind === 'markdown') {
          text = text.replace(/(!?\[[^\]]*\]\()(<[^>]+>|[^)\s]+)((?:\s+"[^"]*")?\))/g, (all, open: string, link: string, close: string) => {
            const url = resolveMedia(d.path, link.replace(/^<|>$/g, ''))
            return url ? `${open}${url}${close}` : all
          })
        }
        doc.text = text
      }
      return doc
    })
    .sort((a, b) => a.key.split('/').length - b.key.split('/').length)
}
