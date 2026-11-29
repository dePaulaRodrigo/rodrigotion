// Turns imported documents into editor blocks and creates the pages.
//
// Notion exports get special care, so a page comes back looking the way it did:
// callouts, toggles, columns, coloured blocks and highlights are recognised in
// both its HTML and Markdown exports. PDFs only give back their text (headings
// are guessed from font size), since a PDF doesn't record what the blocks were.

import { BlockNoteEditor } from '@blocknote/core'
import type { ImportedDoc, PropertyValue } from '@shared/types'
import { api } from './api'
import { editorOptions, embedUrl, schema } from './blocks'
import { guessType, parseCsv, parseDate, type Guess } from './csv'
export { guessType, parseCsv, parseDate }

type Block = ReturnType<AppEditorType['tryParseHTMLToBlocks']>[number]
type AppEditorType = typeof schema.BlockNoteEditor
type AnyBlock = { type: string; props?: Record<string, unknown>; content?: unknown; children?: AnyBlock[] }

/** How a link inside text points at a Rubicon page: "#page/<id>" (App opens it). */
export const PAGE_LINK = '#page/'

let parser: AppEditorType | null = null
function editor(): AppEditorType {
  // A hidden editor, used only to convert HTML/Markdown to blocks.
  parser ??= BlockNoteEditor.create({ schema, ...editorOptions }) as unknown as AppEditorType
  return parser
}

const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']

/** Notion's "block-color-gray_background" / "highlight-red" classes → our colour props. */
function colorFromClass(cls: string, prefix: string): { textColor?: string; backgroundColor?: string } {
  const m = cls.match(new RegExp(`${prefix}-(\\w+?)(_background)?(\\s|$)`))
  if (!m || !COLORS.includes(m[1])) return {}
  return m[2] ? { backgroundColor: m[1] } : { textColor: m[1] }
}

/** Inline content of the first block in some HTML (for callout text, toggle titles). */
function inlineOf(html: string): { content: unknown; rest: Block[] } {
  const blocks = editor().tryParseHTMLToBlocks(html)
  const first = blocks[0] as AnyBlock | undefined
  if (first && Array.isArray(first.content)) return { content: first.content, rest: blocks.slice(1) }
  return { content: [], rest: blocks }
}

function convertElements(elements: Element[]): AnyBlock[] {
  const out: AnyBlock[] = []
  for (const el of elements) {
    const cls = el.getAttribute('class') ?? ''
    const color = colorFromClass(cls, 'block-color')

    // Callout: <figure class="callout"><div><span class="icon">💡</span></div><div>text</div></figure>
    if (el.matches('figure.callout, aside')) {
      const iconEl = el.querySelector('.icon')
      const icon = iconEl?.textContent?.trim() || '💡'
      const body = el.matches('aside') ? el : (el.lastElementChild ?? el)
      let html = body.innerHTML
      // In Markdown exports the icon is the first character of the text.
      if (el.matches('aside')) html = html.replace(/^(\s*<p[^>]*>)?\s*\p{Extended_Pictographic}\uFE0F?\s*/u, '$1')
      const { content, rest } = inlineOf(html)
      out.push({
        type: 'callout',
        props: { icon: el.matches('aside') ? (body.textContent?.trim().match(/^\p{Extended_Pictographic}/u)?.[0] ?? icon) : icon, backgroundColor: color.backgroundColor ?? 'gray' },
        content,
        children: rest as AnyBlock[]
      })
      continue
    }

    // Toggle: <ul class="toggle"><li><details><summary>Title</summary>children</details></li></ul>
    const details = el.matches('details') ? el : el.matches('ul.toggle') ? el.querySelector(':scope > li > details') : null
    if (details) {
      const summary = details.querySelector(':scope > summary')
      const heading = summary?.querySelector('h1, h2, h3')
      const { content } = inlineOf(heading ? heading.innerHTML : (summary?.innerHTML ?? ''))
      const children = convertElements([...details.children].filter((c) => c !== summary))
      out.push(
        heading
          ? { type: 'heading', props: { level: Number(heading.tagName[1]), isToggleable: true, ...color }, content, children }
          : { type: 'toggleListItem', props: { ...color }, content, children }
      )
      continue
    }

    // Columns: <div class="column-list"><div class="column">…</div>…</div>
    if (el.matches('.column-list')) {
      const columns = [...el.children].filter((c) => c.matches('.column'))
      if (columns.length >= 2) {
        out.push({
          type: 'columnList',
          children: columns.map((c) => ({ type: 'column', children: convertElements([...c.children]) }))
        })
        continue
      }
    }

    // Anything else: let the editor read it, then apply Notion's block colour.
    const blocks = editor().tryParseHTMLToBlocks(el.outerHTML) as AnyBlock[]
    if (color.backgroundColor || color.textColor) {
      for (const b of blocks) b.props = { ...b.props, ...color }
    }
    out.push(...blocks)
  }
  return out
}

interface FromHtml {
  title: string | null
  blocks: AnyBlock[]
  icon?: string | null
  cover?: string | null
  coverY?: number
}

function fromHtml(html: string): FromHtml {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // A database in the page: Notion's HTML export shows a box with a link to its
  // CSV. Made a paragraph holding only that link, which importDocs turns into
  // the database itself.
  for (const box of doc.querySelectorAll('.collection-content')) {
    const a = box.querySelector('a[href$=".csv" i]')
    if (!a) continue
    const p = doc.createElement('p')
    const link = doc.createElement('a')
    link.setAttribute('href', a.getAttribute('href') ?? '')
    link.textContent = box.querySelector('.collection-title')?.textContent?.trim() || 'Database'
    p.appendChild(link)
    box.replaceWith(p)
  }
  // A link to another page: a paragraph holding only that link (a page link block later).
  for (const fig of doc.querySelectorAll('figure.link-to-page')) {
    const a = fig.querySelector('a[href]')
    if (!a) continue
    const p = doc.createElement('p')
    const link = doc.createElement('a')
    link.setAttribute('href', a.getAttribute('href') ?? '')
    link.textContent = a.textContent?.trim() || 'Page'
    p.appendChild(link)
    fig.replaceWith(p)
  }
  // Notion highlights: <mark class="highlight-gray_background"> → our colour styles.
  for (const mark of doc.querySelectorAll('mark[class*="highlight-"]')) {
    const c = colorFromClass(mark.getAttribute('class') ?? '', 'highlight')
    const span = doc.createElement('span')
    if (c.backgroundColor) {
      span.dataset.styleType = 'backgroundColor'
      span.dataset.value = c.backgroundColor
    } else if (c.textColor) {
      span.dataset.styleType = 'textColor'
      span.dataset.value = c.textColor
    }
    span.innerHTML = mark.innerHTML
    mark.replaceWith(span)
  }
  const title = doc.querySelector('h1.page-title')?.textContent?.trim() || doc.querySelector('title')?.textContent?.trim() || null
  const body = doc.querySelector('.page-body') ?? doc.body
  // Notion's page icon: an emoji, or a picture (stored in the app by prepareImport).
  const iconEl = doc.querySelector('.page-header-icon .icon')
  const iconText = iconEl?.textContent?.trim() || null
  const iconSrc = iconEl?.getAttribute('src') ?? ''
  const icon = iconSrc.startsWith('rodrigotion-file:') ? iconSrc : iconText && /\p{Extended_Pictographic}/u.test(iconText) ? iconText : null
  // The cover picture, and which part of it showed ("object-position: center 30%").
  const coverEl = doc.querySelector('img.page-cover-image')
  const coverSrc = coverEl?.getAttribute('src') ?? ''
  const cover = coverSrc.startsWith('rodrigotion-file:') ? coverSrc : null
  const y = (coverEl?.getAttribute('style') ?? '').match(/object-position:\s*\S+\s+([\d.]+)%/)
  doc.querySelector('header')?.remove() // Notion's page header (title, properties) is not body content
  return { title, icon, cover, coverY: y ? Number(y[1]) : 50, blocks: convertElements([...body.children]) }
}

function fromMarkdown(md: string): { title: string | null; blocks: AnyBlock[] } {
  let text = md
  let title: string | null = null
  const first = text.match(/^\s*#\s+(.+)\n/)
  if (first) {
    title = first[1].trim()
    text = text.slice(first[0].length)
  }
  // Notion writes callouts as <aside> blocks inside Markdown: handle those as HTML.
  const parts = text.split(/(<aside>[\s\S]*?<\/aside>)/g)
  const blocks: AnyBlock[] = []
  for (const part of parts) {
    if (!part.trim()) continue
    if (part.startsWith('<aside>')) {
      const inner = part.slice(7, -8).trim()
      blocks.push(...fromHtml(`<aside>${markdownToHtml(inner)}</aside>`).blocks)
    } else blocks.push(...(editor().tryParseMarkdownToBlocks(part) as AnyBlock[]))
  }
  return { title, blocks }
}

function markdownToHtml(md: string): string {
  const e = editor()
  return e.blocksToHTMLLossy(e.tryParseMarkdownToBlocks(md))
}

function fromCsv(text: string): AnyBlock[] {
  const rows = parseCsv(text)
  if (rows.length === 0) return []
  const width = Math.max(...rows.map((r) => r.length))
  return [
    {
      type: 'table',
      content: {
        type: 'tableContent',
        headerRows: 1,
        rows: rows.map((r) => ({
          cells: Array.from({ length: width }, (_, i) => [{ type: 'text', text: r[i] ?? '', styles: {} }])
        }))
      }
    }
  ]
}

async function fromPdf(data: Uint8Array): Promise<AnyBlock[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const pdf = await pdfjs.getDocument({ data: data.slice() }).promise
  interface Line {
    text: string
    size: number
    y: number
    page: number
  }
  const lines: Line[] = []
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const content = await page.getTextContent()
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue
      const y = Math.round(item.transform[5])
      const size = Math.round(Math.hypot(item.transform[2], item.transform[3]))
      const last = lines[lines.length - 1]
      if (last && last.page === p && Math.abs(last.y - y) <= 2) last.text += (item.hasEOL || last.text.endsWith(' ') ? '' : ' ') + item.str
      else lines.push({ text: item.str, size, y, page: p })
    }
  }
  if (lines.length === 0) return []
  // The most common size is body text; clearly bigger lines are headings.
  const counts = new Map<number, number>()
  for (const l of lines) counts.set(l.size, (counts.get(l.size) ?? 0) + l.text.length)
  const body = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
  const blocks: AnyBlock[] = []
  let paragraph: Line[] = []
  const flush = (): void => {
    if (paragraph.length === 0) return
    const text = paragraph.map((l) => l.text.trim()).join(' ').replace(/\s+/g, ' ')
    blocks.push({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }] })
    paragraph = []
  }
  lines.forEach((l, i) => {
    const prev = lines[i - 1]
    if (l.size >= body * 1.25) {
      flush()
      const level = l.size >= body * 1.8 ? 1 : l.size >= body * 1.45 ? 2 : 3
      blocks.push({ type: 'heading', props: { level }, content: [{ type: 'text', text: l.text.trim(), styles: {} }] })
      return
    }
    // A bigger gap than usual between lines starts a new paragraph.
    if (prev && (prev.page !== l.page || prev.y - l.y > l.size * 1.8)) flush()
    paragraph.push(l)
  })
  flush()
  return blocks
}

function plainText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((n: { text?: string; content?: unknown }) => (typeof n.text === 'string' ? n.text : plainText(n.content)))
    .join('')
}

const ATTACHMENT = /^\s*attachment:[0-9a-f\s-]+:(.+?)\s*$/i

/**
 * Tidies what Notion exports leave behind:
 *  - a line that is only a YouTube/Vimeo link becomes a video player, as it was in Notion;
 *  - "attachment:<id>:<file>" lines (video files Notion doesn't export usefully)
 *    become a short gray note saying which file is missing;
 *  - images whose file wasn't in the export become a note too, instead of a broken image.
 */
export function tidyBlocks(blocks: AnyBlock[]): AnyBlock[] {
  return blocks.map((b) => {
    const children = Array.isArray(b.children) ? tidyBlocks(b.children) : b.children
    if (b.type === 'paragraph') {
      const text = plainText(b.content).trim()
      if (text && !/\s/.test(text) && embedUrl(text)) return { type: 'embed', props: { url: text } }
      const att = text.match(ATTACHMENT)
      if (att) {
        const name = att[1].replace(/\s+/g, ' ')
        return {
          type: 'paragraph',
          props: { textColor: 'gray' },
          content: [{ type: 'text', text: `🎬 ${name}: video file not imported. Upload it to YouTube and use /video.`, styles: {} }],
          children
        }
      }
    }
    if ((b.type === 'image' || b.type === 'video' || b.type === 'audio' || b.type === 'file') && typeof b.props?.url === 'string') {
      const url = b.props.url
      if (/^attachment:/i.test(url) || (!/^(https?:|rodrigotion-file:|data:)/i.test(url) && url !== '')) {
        const name = (url.match(/:([^:]+)$/)?.[1] ?? url).split('/').pop()
        const label = [b.props.caption, b.props.name].find((v) => typeof v === 'string' && v && v !== name) as string | undefined
        const caption = label ? `${label} — ` : ''
        return {
          type: 'paragraph',
          props: { textColor: 'gray' },
          content: [{ type: 'text', text: `🖼 ${caption}${name}: file not found in the export.`, styles: {} }],
          children
        }
      }
    }
    return { ...b, children }
  })
}

/** Converts a document to blocks (and the title written inside it, if any). */
interface Converted {
  title: string | null
  blocks: AnyBlock[]
  icon: string | null
  cover: string | null
  coverY: number
}

async function toBlocks(doc: ImportedDoc): Promise<Converted> {
  let title: string | null = null
  let icon: string | null = null
  let cover: string | null = null
  let coverY = 50
  let blocks: AnyBlock[] = []
  if (doc.kind === 'html') {
    const r = fromHtml(doc.text ?? '')
    ;({ title, blocks } = r)
    icon = r.icon ?? null
    cover = r.cover ?? null
    coverY = r.coverY ?? 50
  }
  else if (doc.kind === 'markdown') ({ title, blocks } = fromMarkdown(doc.text ?? ''))
  else if (doc.kind === 'csv') blocks = fromCsv(doc.text ?? '')
  else if (doc.kind === 'pdf' && doc.data) blocks = await fromPdf(doc.data)
  blocks = tidyBlocks(blocks)
  // No title in the file or its name: use the first heading.
  if (!title && (!doc.title || doc.title === 'Untitled')) {
    const heading = blocks.find((b) => b.type === 'heading')
    title = heading ? plainText(heading.content).trim() || null : null
  }
  return { title, blocks, icon, cover, coverY }
}

/** Sets an imported page's icon and cover, when it had them. */
async function decorate(pageId: string, c: { icon: string | null; cover: string | null; coverY: number }): Promise<void> {
  if (c.icon || c.cover) await api.updatePage(pageId, { ...(c.icon ? { icon: c.icon } : {}), ...(c.cover ? { cover: c.cover, coverY: c.coverY } : {}) })
}

async function saveBlocks(pageId: string, blocks: AnyBlock[]): Promise<void> {
  if (blocks.length === 0) return
  // Round-trip through the editor so the saved JSON is complete and valid.
  const e = editor()
  e.replaceBlocks(e.document, blocks as never)
  await api.savePageContent(pageId, JSON.stringify(e.document))
  await api.endEditingSession(pageId)
}

// ---- CSV → database ------------------------------------------------------------------

/**
 * A CSV becomes a full-page database. When it came from Notion with its page
 * folder ("Lessons.csv" + "Lessons/Food.md"), each row also gets its page body.
 */
/** Relation columns are linked after every database is in (they can point at each other). */
interface PendingRelation {
  databaseId: string
  name: string
  /** row page id → linked file paths (relative to the zip root, without extension) */
  links: Map<string, string[]>
}

/** "Caio (Students%20ab12/Caio%20cd34.md), Ana (…)" → the linked file keys. */
function relationKeys(cell: string, csvKey: string): string[] | null {
  const found = [...cell.matchAll(/\(([^()]+?\.(?:md|html))\)/gi)].map((m) => m[1])
  if (found.length === 0) return null
  const dir = csvKey.includes('/') ? csvKey.slice(0, csvKey.lastIndexOf('/') + 1) : ''
  return found.map((p) => {
    let path = p
    try {
      path = decodeURIComponent(p)
    } catch {
      /* keep */
    }
    const parts: string[] = []
    for (const seg of (dir + path).split('/')) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    return parts.join('/').replace(/\.(md|html)$/i, '')
  })
}

async function importDatabase(
  csv: ImportedDoc,
  rowDocs: ImportedDoc[],
  parentId: string | null,
  rowIds: Map<string, string>,
  pending: PendingRelation[],
  inline = false,
  onRow: () => void = () => {},
  place: (pageId: string, docKey: string, blocks: AnyBlock[]) => Promise<AnyBlock[]> = async (_p, _k, b) => b
): Promise<{ pageId: string; databaseId: string }> {
  const table = parseCsv(csv.text ?? '')
  const header = table[0] ?? ['Name']
  const body = table.slice(1)
  // An inline database sits in its page (Notion's "Untitled" ones get no title).
  const title = inline && /^Untitled( Database)?$/.test(csv.title) ? '' : csv.title
  const database = await api.createDatabase(parentId, inline, title)
  if (!inline) await api.updatePage(database.pageId, { title })
  const titleCol = 0
  const propIds: (string | null)[] = []
  const types: (Guess | 'status')[] = []
  const statusOptions = new Map<string, string>()
  // A column whose values all link to exported pages is a relation (linked at the end).
  const relationCols = new Set<number>()
  for (let c = 1; c < header.length; c++) {
    const filled = body.map((r) => (r[c] ?? '').trim()).filter(Boolean)
    if (filled.length > 0 && filled.every((v) => relationKeys(v, csv.key) !== null)) relationCols.add(c)
  }
  const relationLinks = new Map<number, Map<string, string[]>>()
  const guesses = header.map((_, c) => guessType(body.map((r) => r[c] ?? '')))
  const checkboxCols = guesses.map((g, c) => (c > 0 && g === 'checkbox' && !relationCols.has(c) ? c : -1)).filter((c) => c >= 0)
  /** Notion's Progress formula exported as "50%": the share of ticked boxes in each row. */
  const isProgress = (c: number): boolean => {
    const cells = body.map((r) => (r[c] ?? '').trim())
    if (checkboxCols.length === 0 || !cells.some(Boolean) || !cells.every((v) => v === '' || /^\d+(\.\d+)?%$/.test(v))) return false
    return body.every((r, i) => {
      if (cells[i] === '') return true
      const ticked = checkboxCols.filter((k) => /^(yes|true)$/i.test((r[k] ?? '').trim())).length
      return Math.abs(parseFloat(cells[i]) - (100 * ticked) / checkboxCols.length) < 1
    })
  }
  for (let c = 0; c < header.length; c++) {
    if (relationCols.has(c)) {
      propIds.push(null)
      types.push('text')
      const links = new Map<string, string[]>()
      relationLinks.set(c, links)
      pending.push({ databaseId: database.id, name: header[c].trim() || 'Related', links })
      continue
    }
    if (c === titleCol) {
      propIds.push('title')
      types.push('text')
      // Keep the CSV's name for the title column.
      if (header[c].trim() && header[c].trim() !== 'Name') await api.updateProperty(database.id, 'title', { name: header[c].trim() })
      continue
    }
    const name = header[c].trim() || `Column ${c + 1}`
    if (guesses[c] === 'number' && isProgress(c)) {
      // Becomes the app's own Progress calculation, so it keeps counting the boxes.
      await api.addProperty(database.id, 'calculation', name, { calculation: 'checkedShare' })
      propIds.push(null)
      types.push('text')
      continue
    }
    // Notion's Status column (its values are Not started / In progress / Done and the like).
    const type = guesses[c] === 'select' && /^status$/i.test(name) ? 'status' : guesses[c]
    const prop = await api.addProperty(database.id, type, name, {})
    if (type === 'number' && body.some((r) => (r[c] ?? '').trim().endsWith('%'))) {
      await api.updateProperty(database.id, prop.id, { numberFormat: 'percent' })
    }
    propIds.push(prop.id)
    types.push(type)
    if (type === 'status') {
      for (const o of prop.options ?? []) statusOptions.set(`${prop.id}|${o.name.toLowerCase()}`, o.id)
    }
  }
  const optionIds = new Map<string, string>(statusOptions)
  const option = async (propId: string, name: string): Promise<string> => {
    const key = `${propId}|${name.toLowerCase()}`
    if (!optionIds.has(key)) optionIds.set(key, (await api.addOption(database.id, propId, name)).id)
    return optionIds.get(key)!
  }
  // Choices are listed in natural order (A1, A2, B1…), not in the order rows mention them.
  for (let c = 0; c < header.length; c++) {
    const id = propIds[c]
    if (!id || id === 'title' || (types[c] !== 'select' && types[c] !== 'multiSelect')) continue
    const names = new Set<string>()
    for (const r of body) {
      const raw = (r[c] ?? '').trim()
      if (!raw) continue
      for (const n of types[c] === 'multiSelect' ? raw.split(/,\s*/) : [raw]) if (n) names.add(n)
    }
    const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    for (const n of sorted) await option(id, n)
  }
  // A row's page, by its title. Several pages can share one ("Phrasal Verbs" twice):
  // then the one whose properties (its date…) match the row's values.
  const byTitle = new Map<string, ImportedDoc[]>()
  for (const d of rowDocs) {
    const k = d.title.toLowerCase()
    byTitle.set(k, [...(byTitle.get(k) ?? []), d])
  }
  const pageFor = (row: string[]): ImportedDoc | undefined => {
    const list = byTitle.get((row[titleCol] ?? '').trim().toLowerCase())
    if (!list || list.length === 0) return undefined
    let best = 0
    let bestScore = -1
    list.forEach((d, i) => {
      const head = (d.text ?? '').slice(0, 20000)
      const score = row.slice(1).filter((v) => v.trim() && head.includes(v.trim())).length
      if (score > bestScore) {
        best = i
        bestScore = score
      }
    })
    return list.splice(best, 1)[0]
  }
  for (const r of body) {
    const title = (r[titleCol] ?? '').trim()
    const page = await api.createRow(database.id, { title, templateId: null })
    for (const [c, links] of relationLinks) {
      const keys = relationKeys(r[c] ?? '', csv.key)
      if (keys) links.set(page.id, keys)
    }
    for (let c = 0; c < header.length; c++) {
      const id = propIds[c]
      const raw = (r[c] ?? '').trim()
      if (!id || id === 'title' || raw === '') continue
      let value: PropertyValue = null
      switch (types[c]) {
        case 'checkbox':
          value = /^(yes|true)$/i.test(raw)
          break
        case 'number': {
          const n = parseFloat(raw.replace(',', '.'))
          value = Number.isFinite(n) ? (raw.endsWith('%') ? n / 100 : n) : null
          break
        }
        case 'date':
          value = parseDate(raw)
          break
        case 'select':
        case 'status':
          value = await option(id, raw)
          break
        case 'multiSelect':
          value = []
          for (const part of raw.split(/,\s*/).filter(Boolean)) (value as string[]).push(await option(id, part))
          break
        default:
          value = raw
      }
      if (value !== null) await api.setRowProp(page.id, id, value)
    }
    // The row's page body, from Notion's page file, without the property lines at its top.
    const doc = pageFor(r)
    if (doc) rowIds.set(doc.key, page.id)
    if (doc) onRow()
    if (doc) {
      if (doc.kind === 'markdown' && doc.text) {
        const names = header.map((h) => h.trim().toLowerCase())
        const lines = doc.text.split('\n')
        let i = 0
        if (/^#\s/.test(lines[0] ?? '')) i = 1
        while (i < lines.length && (lines[i].trim() === '' || names.includes(lines[i].split(':')[0].trim().toLowerCase()))) i++
        doc.text = lines.slice(i).join('\n')
      }
      const converted = await toBlocks(doc)
      const { blocks } = converted
      await decorate(page.id, converted)
      // Notion's HTML pages repeat the properties in a table at the top.
      const clean = doc.kind === 'html' ? blocks.filter((b, k) => !(k === 0 && b.type === 'table')) : blocks
      // Tables and page links inside the row's page are placed like a page's.
      await saveBlocks(page.id, await place(page.id, doc.key, clean))
    }
  }
  return { pageId: database.pageId, databaseId: database.id }
}

/** "Folder/Name%20id.csv" in a page at `pageKey` → the CSV's import key. */
function linkedKey(href: string, pageKey: string, ext: string): string | null {
  if (/^[a-z]+:/i.test(href) || !href.toLowerCase().endsWith(`.${ext}`)) return null
  let path = href
  try {
    path = decodeURIComponent(href)
  } catch {
    /* keep */
  }
  const dir = pageKey.includes('/') ? pageKey.slice(0, pageKey.lastIndexOf('/') + 1) : ''
  const parts: string[] = []
  for (const seg of (dir + path).split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/').slice(0, -(ext.length + 1))
}

/**
 * Removes the view settings Notion's Markdown export writes under a table's
 * link: blocks of lines that start with "sort:", "filter:" or "group:".
 */
export function dropViewSettings(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  const csvLink = /^\s*\[[^\]]*\]\([^)\s]+\.csv\)\s*$/i
  const setting = /^\s*(sort|filter|filters|group|group by|sub-group|subgroup):\s*$/i
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i])
    if (!csvLink.test(lines[i])) continue
    // After the link: blank lines, then any "sort:" blocks (a heading line and
    // the lines under it, up to a blank line).
    let j = i + 1
    for (;;) {
      let k = j
      while (k < lines.length && !lines[k].trim()) k++
      if (k >= lines.length || !setting.test(lines[k])) break
      k++
      while (k < lines.length && lines[k].trim()) k++
      j = k
    }
    i = j - 1
  }
  return out.join('\n')
}

/** A paragraph that is only a link: its address. */
function soleLink(b: AnyBlock): string | null {
  if (b.type !== 'paragraph' || !Array.isArray(b.content)) return null
  const parts = (b.content as { type?: string; href?: string; text?: string }[]).filter((n) => !(n.type === 'text' && !n.text?.trim()))
  return parts.length === 1 && parts[0].type === 'link' && parts[0].href ? parts[0].href : null
}

/** Creates pages for the imported documents. Returns the id of the first page made. */
export async function importDocs(
  input: ImportedDoc[],
  parentId: string | null,
  onProgress?: (done: number, total: number) => void
): Promise<{ first: string | null; count: number }> {
  let docs = input
  // Progress: one step per document (pages, class pages, databases).
  let done = 0
  let lastReport = 0
  const step = (n = 1): void => {
    done += n
    const now = Date.now()
    if (onProgress && now - lastReport > 250) {
      lastReport = now
      onProgress(Math.min(done, docs.length), docs.length)
    }
  }
  const pageIds = new Map<string, string>()
  let first: string | null = null
  let count = 0
  // Notion exports a database twice: "X.csv" (current view) and "X_all.csv"
  // (every row). Keep the full one, under the plain name.
  const keys = new Set(docs.map((d) => d.key))
  docs = docs
    .filter((d) => !(d.kind === 'csv' && keys.has(`${d.key}_all`)))
    .map((d) => (d.kind === 'csv' && d.key.endsWith('_all') ? { ...d, key: d.key.slice(0, -4), title: d.title.replace(/_all$/, '') } : d))
  // Documents inside a CSV's folder are that database's rows.
  const csvKeys = new Set(docs.filter((d) => d.kind === 'csv').map((d) => d.key))
  const isRow = (d: ImportedDoc): boolean => !!d.parentKey && csvKeys.has(d.parentKey) && d.kind !== 'csv'
  const rowIds = new Map<string, string>()
  const pending: PendingRelation[] = []
  // A database linked from a page's body sits inline in that page, as it did in Notion.
  const csvByKey = new Map(docs.filter((d) => d.kind === 'csv').map((d) => [d.key, d]))
  const inlineCsv = new Set<string>()
  // Notion's HTML export gives a full-page database its own page too ("2026.html",
  // holding only a link to "2026_all.csv"): that page is the database itself.
  /** The database a link points at ("X_all.csv" is kept under the plain name "X"). */
  const csvKeyOf = (href: string, from: string): string | null => {
    const k = linkedKey(href, from, 'csv')
    if (!k) return null
    if (csvByKey.has(k)) return k
    return k.endsWith('_all') && csvByKey.has(k.slice(0, -4)) ? k.slice(0, -4) : null
  }
  // Notion's Markdown export writes a table's view settings under its link
  // ("sort:" / "Date: ascending"): not content.
  docs = docs.map((d) => (d.kind === 'markdown' && d.text ? { ...d, text: dropViewSettings(d.text) } : d))
  // (Markdown exports do the same: "2026.md" holding only the link to "2026_all.csv".)
  const databasePages = new Map(docs.filter((d) => (d.kind === 'html' || d.kind === 'markdown') && csvByKey.has(d.key)).map((d) => [d.key, d]))
  for (const d of docs) {
    if (!d.text || databasePages.has(d.key)) continue
    const links =
      d.kind === 'markdown'
        ? [...d.text.matchAll(/^\s*\[[^\]]*\]\(([^)\s]+\.csv)\)\s*$/gim)].map((m) => m[1])
        : d.kind === 'html'
          ? [...d.text.matchAll(/href="([^"]+\.csv)"/gi)].map((m) => m[1])
          : []
    for (const href of links) {
      const k = csvKeyOf(href, d.key)
      if (k) inlineCsv.add(k)
    }
  }
  /** Links to other imported pages, made page links once every page exists. */
  const pageLinks: { pageId: string; keys: string[] }[] = []
  const docKeys = new Set(docs.map((d) => d.key))
  const pageKeyOf = (href: string, from: string): string | null => {
    const k = linkedKey(href, from, 'html') ?? linkedKey(href, from, 'md')
    return k && docKeys.has(k) ? k : null
  }
  /**
   * A page's blocks as they go in Rubicon: a link alone to a CSV becomes that
   * database, in place; a link alone to another page of the export becomes a
   * page link; a link to a Notion view of a database kept elsewhere becomes a
   * note. Used for pages and for database rows alike (a student can be a row
   * of "Active Students" and hold her own lesson tables).
   */
  const placeBlocks = async (pageId: string, docKey: string, raw: AnyBlock[]): Promise<AnyBlock[]> => {
    const blocks: AnyBlock[] = []
    for (const b of raw) {
      const href = soleLink(b)
      const csvKey = href ? csvKeyOf(href, docKey) : null
      const csv = csvKey && inlineCsv.has(csvKey) ? csvByKey.get(csvKey) : undefined
      if (csv && !pageIds.has(csv.key)) {
        pageIds.set(csv.key, pageId)
        const d = await importDatabase(csv, docs.filter((x) => isRow(x) && x.parentKey === csv.key), pageId, rowIds, pending, true, step, placeBlocks)
        blocks.push({ type: 'database', props: { databaseId: d.databaseId } })
      } else if (href && pageKeyOf(href, docKey)) {
        // A link to another page of the export: a page link, filled in at the end.
        const key = pageKeyOf(href, docKey)!
        blocks.push({ type: 'pageLink', props: { pageId: `import:${key}` } })
        const entry = pageLinks.find((x) => x.pageId === pageId)
        if (entry) entry.keys.push(key)
        else pageLinks.push({ pageId, keys: [key] })
      } else if (href && /^https?:\/\/([\w-]+\.)?notion\.(so|site|com)\//i.test(href)) {
        // A linked view of a database stored elsewhere in Notion: say what's missing.
        const name = plainText(b.content).trim() || 'A database'
        blocks.push({
          type: 'paragraph',
          props: { textColor: 'gray' },
          content: [{ type: 'text', text: `🔗 "${name}" was a view of a database kept elsewhere in Notion, so it wasn't in this export. Import that database, then type /linked here to show it.`, styles: {} }]
        })
      } else blocks.push(b)
    }
    // Links to other pages of the export inside text ("see [Grammar](Grammar%20id.md)"):
    // pointed at the imported page, filled in at the end like page links.
    const inText: string[] = []
    const relink = (content: unknown): void => {
      if (Array.isArray(content)) {
        for (const n of content as { type?: string; href?: string; content?: unknown }[]) {
          if (n?.type === 'link' && typeof n.href === 'string') {
            const key = pageKeyOf(n.href, docKey)
            if (key) {
              n.href = `${PAGE_LINK}import:${key}`
              inText.push(key)
            }
          } else if (n?.content) relink(n.content)
        }
      } else if (content && typeof content === 'object') {
        for (const row of (content as { rows?: { cells?: unknown[] }[] }).rows ?? [])
          for (const cell of row.cells ?? []) relink(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content)
      }
    }
    const walk = (list: AnyBlock[]): void => {
      for (const b of list) {
        relink(b.content)
        if (b.children) walk(b.children)
      }
    }
    walk(blocks)
    if (inText.length) {
      const entry = pageLinks.find((x) => x.pageId === pageId)
      if (entry) entry.keys.push(...inText)
      else pageLinks.push({ pageId, keys: inText })
    }
    return blocks
  }

  for (const doc of docs) {
    if (isRow(doc)) continue // counted when its database is made
    step()
    if (doc.kind === 'csv' && inlineCsv.has(doc.key)) continue
    if (doc.kind !== 'csv' && databasePages.has(doc.key)) continue // made with its CSV
    // Its place: a page of the import, or a row (pages inside a database row).
    const parent = (doc.parentKey && (pageIds.get(doc.parentKey) ?? rowIds.get(doc.parentKey))) || parentId
    if (doc.kind === 'csv') {
      const { pageId } = await importDatabase(doc, docs.filter((d) => isRow(d) && d.parentKey === doc.key), parent, rowIds, pending, false, step, placeBlocks)
      const own = databasePages.get(doc.key)
      if (own) await decorate(pageId, await toBlocks(own))
      pageIds.set(doc.key, pageId)
      first ??= pageId
      count++
      continue
    }
    const converted = await toBlocks(doc)
    const { title, blocks: raw } = converted
    const page = await api.createPage(parent, title || doc.title)
    await decorate(page.id, converted)
    pageIds.set(doc.key, page.id)
    first ??= page.id
    count++
    await saveBlocks(page.id, await placeBlocks(page.id, doc.key, raw))
  }
  await linkRelations(pending, rowIds, pageIds)
  // Page links: now that every page exists, point them at the right ones.
  for (const { pageId } of pageLinks) {
    const page = await api.getPage(pageId)
    if (!page?.content) continue
    const idOf = (key: string): string | undefined => pageIds.get(key) ?? rowIds.get(key)
    const fixText = (content: unknown): unknown => {
      if (Array.isArray(content)) {
        return (content as { type?: string; href?: string; content?: unknown }[]).flatMap((n) => {
          if (n?.type === 'link' && typeof n.href === 'string' && n.href.startsWith(`${PAGE_LINK}import:`)) {
            const id = idOf(n.href.slice(`${PAGE_LINK}import:`.length))
            // Not imported after all: keep the words, drop the dead link.
            return id ? [{ ...n, href: `${PAGE_LINK}${id}` }] : ((n.content as unknown[]) ?? [])
          }
          return n?.content ? [{ ...n, content: fixText(n.content) }] : [n]
        })
      }
      if (content && typeof content === 'object' && Array.isArray((content as { rows?: unknown[] }).rows)) {
        const t = content as { rows: { cells?: unknown[] }[] }
        return {
          ...t,
          rows: t.rows.map((row) => ({
            ...row,
            cells: (row.cells ?? []).map((cell) =>
              Array.isArray(cell) ? fixText(cell) : { ...(cell as object), content: fixText((cell as { content?: unknown })?.content) }
            )
          }))
        }
      }
      return content
    }
    const fix = (list: AnyBlock[]): AnyBlock[] =>
      list.flatMap((b): AnyBlock[] => {
        const target = b.type === 'pageLink' ? String(b.props?.pageId ?? '') : ''
        if (target.startsWith('import:')) {
          const id = idOf(target.slice('import:'.length))
          return id ? [{ ...b, props: { ...b.props, pageId: id } }] : [] // not imported after all
        }
        return [{ ...b, content: fixText(b.content), children: b.children ? fix(b.children) : b.children }]
      })
    await api.savePageContent(pageId, JSON.stringify(fix(JSON.parse(page.content) as AnyBlock[])))
  }
  return { first, count }
}

/** Turns relation columns into real links between the imported databases' rows. */
async function linkRelations(pending: PendingRelation[], rowIds: Map<string, string>, pageIds: Map<string, string>): Promise<void> {
  for (const rel of pending) {
    const resolved = new Map<string, string[]>()
    let target: string | null = null
    for (const [rowId, keys] of rel.links) {
      const ids = keys.map((k) => rowIds.get(k) ?? pageIds.get(k)).filter((x): x is string => !!x)
      if (ids.length === 0) continue
      if (!target) target = (await api.getPage(ids[0]))?.databaseId ?? null
      resolved.set(rowId, ids)
    }
    if (!target) {
      // Links to pages that weren't part of the import: keep the names as text.
      const prop = await api.addProperty(rel.databaseId, 'text', rel.name, {})
      for (const [rowId, keys] of rel.links) {
        await api.setRowProp(rowId, prop.id, keys.map((k) => k.split('/').pop()!.replace(/\s+[0-9a-f]{32}$/i, '')).join(', '))
      }
      continue
    }
    // One-way here: the other database's own column (if exported) becomes its own relation.
    const prop = await api.addProperty(rel.databaseId, 'relation', rel.name, { relationDatabaseId: target, twoWay: false })
    for (const [rowId, ids] of resolved) {
      const rows = []
      for (const id of ids) if ((await api.getPage(id))?.databaseId === target) rows.push(id)
      if (rows.length) await api.setRowProp(rowId, prop.id, rows)
    }
  }
}

/**
 * Markdown written by Claude (through the connector) → editor blocks.
 * Same Markdown as imports, plus the stand-ins the connector uses when it
 * shows a page to Claude: <aside>💡 text</aside> for a callout,
 * <teacher>text</teacher> for a teacher-only note and a line
 * [Page: Title](page:ID) for a link to another page. A first "# Heading" stays
 * part of the body (it is not taken as the page title).
 */
export function markdownForClaude(md: string): AnyBlock[] {
  const blocks: AnyBlock[] = []
  const parts = md.replace(/\r\n/g, '\n').split(/(<aside>[\s\S]*?<\/aside>|<teacher>[\s\S]*?<\/teacher>)/g)
  for (const part of parts) {
    if (!part.trim()) continue
    if (part.startsWith('<aside>')) {
      blocks.push(...fromHtml(`<aside>${markdownToHtml(part.slice(7, -8).trim())}</aside>`).blocks)
    } else if (part.startsWith('<teacher>')) {
      const { content } = inlineOf(markdownToHtml(part.slice(9, -10).trim()))
      blocks.push({ type: 'teacherNote', content })
    } else {
      // Page links on a line of their own become page-link blocks.
      const pieces = part.split(/^\s*\[Page:[^\]]*\]\(page:([\w-]+)\)\s*$/m)
      pieces.forEach((piece, i) => {
        if (i % 2 === 1) blocks.push({ type: 'pageLink', props: { pageId: piece } })
        else if (piece.trim()) blocks.push(...(editor().tryParseMarkdownToBlocks(piece) as AnyBlock[]))
      })
    }
  }
  return tidyBlocks(blocks)
}
