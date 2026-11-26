// Turns imported documents into editor blocks and creates the pages.
//
// Notion exports get special care, so a page comes back looking the way it did:
// callouts, toggles, columns, coloured blocks and highlights are recognised in
// both its HTML and Markdown exports. PDFs only give back their text (headings
// are guessed from font size), since a PDF doesn't record what the blocks were.

import { BlockNoteEditor } from '@blocknote/core'
import type { ImportedDoc } from '@shared/types'
import { api } from './api'
import { editorOptions, embedUrl, schema } from './blocks'

type Block = ReturnType<AppEditorType['tryParseHTMLToBlocks']>[number]
type AppEditorType = typeof schema.BlockNoteEditor
type AnyBlock = { type: string; props?: Record<string, unknown>; content?: unknown; children?: AnyBlock[] }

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

function fromHtml(html: string): { title: string | null; blocks: AnyBlock[] } {
  const doc = new DOMParser().parseFromString(html, 'text/html')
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
  doc.querySelector('header')?.remove() // Notion's page header (title, properties) is not body content
  return { title, blocks: convertElements([...body.children]) }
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

/** A CSV becomes a simple table; the first row is the header. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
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

/** Creates pages for the imported documents. Returns the id of the first page made. */
export async function importDocs(docs: ImportedDoc[], parentId: string | null): Promise<{ first: string | null; count: number }> {
  const pageIds = new Map<string, string>()
  let first: string | null = null
  for (const doc of docs) {
    let title: string | null = null
    let blocks: AnyBlock[] = []
    if (doc.kind === 'html') ({ title, blocks } = fromHtml(doc.text ?? ''))
    else if (doc.kind === 'markdown') ({ title, blocks } = fromMarkdown(doc.text ?? ''))
    else if (doc.kind === 'csv') blocks = fromCsv(doc.text ?? '')
    else if (doc.kind === 'pdf' && doc.data) blocks = await fromPdf(doc.data)

    blocks = tidyBlocks(blocks)
    // No title in the file or its name: use the first heading.
    if (!title && (!doc.title || doc.title === 'Untitled')) {
      const heading = blocks.find((b) => b.type === 'heading')
      title = heading ? plainText(heading.content).trim() || null : null
    }
    const parent = (doc.parentKey && pageIds.get(doc.parentKey)) || parentId
    const page = await api.createPage(parent, title || doc.title)
    pageIds.set(doc.key, page.id)
    first ??= page.id
    if (blocks.length > 0) {
      // Round-trip through the editor so the saved JSON is complete and valid.
      const e = editor()
      e.replaceBlocks(e.document, blocks as never)
      await api.savePageContent(page.id, JSON.stringify(e.document))
      await api.endEditingSession(page.id)
    }
  }
  return { first, count: docs.length }
}
