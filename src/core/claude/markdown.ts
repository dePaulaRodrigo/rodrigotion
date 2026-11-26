// Turns a page's saved blocks (BlockNote JSON) into text Claude can read:
// Markdown for reading, or an outline with block ids for precise edits.
// Rodrigotion's own blocks get readable stand-ins:
//   callout        <aside>💡 text</aside>  (same form as Notion's Markdown export)
//   teacher note   <teacher>text</teacher>
//   page link      [Page: Title](page:ID)
//   database       [Database: Title](database:ID)
//   columns        <!-- column 1 of 2 --> … <!-- end columns -->
// Colours have no Markdown form; they are noted in comments like <!-- background: yellow -->.

export interface Names {
  page: (id: string) => string | null
  database: (id: string) => string | null
}

export interface Block {
  id?: string
  type?: string
  props?: Record<string, unknown>
  content?: unknown
  children?: Block[]
}

interface Inline {
  type?: string
  text?: string
  href?: string
  styles?: Record<string, unknown>
  content?: unknown
}

export function parseBlocks(json: string | null): Block[] {
  if (!json) return []
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? (v as Block[]) : []
  } catch {
    return []
  }
}

// ---- Markdown ----------------------------------------------------------------

export function blocksToMarkdown(blocks: Block[], names: Names): string {
  const out: string[] = []
  write(blocks, '', out, names)
  // At most one empty line in a row.
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function write(blocks: Block[], indent: string, out: string[], names: Names): void {
  let number = 0
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue
    number = b.type === 'numberedListItem' ? number + 1 : 0
    const text = inline(b.content)
    const p = b.props ?? {}
    const note = colourNote(p)
    const kids = Array.isArray(b.children) ? b.children : []
    const line = (s: string): void => {
      out.push(indent + s + note)
    }
    const childIndent = indent + '  '
    switch (b.type) {
      case 'heading': {
        const hashes = '#'.repeat(Math.min(Math.max(Number(p.level) || 1, 1), 6))
        line(`${p.isToggleable ? '▸ ' : ''}${hashes} ${text}`)
        if (kids.length) write(kids, p.isToggleable ? childIndent : indent, out, names)
        out.push('')
        continue
      }
      case 'bulletListItem':
        line(`- ${text}`)
        break
      case 'numberedListItem':
        line(`${Number(p.start) > 0 && number === 1 ? Number(p.start) : number}. ${text}`)
        break
      case 'checkListItem':
        line(`- [${p.checked ? 'x' : ' '}] ${text}`)
        break
      case 'toggleListItem':
        line(`▸ ${text}`)
        break
      case 'quote':
        line(`> ${text}`)
        break
      case 'codeBlock':
        out.push(`${indent}\`\`\`${typeof p.language === 'string' && p.language !== 'text' ? p.language : ''}`)
        for (const l of plain(b.content).split('\n')) out.push(indent + l)
        out.push(`${indent}\`\`\``)
        break
      case 'divider':
        line('---')
        break
      case 'image':
        line(`![${String(p.caption ?? p.name ?? '')}](${String(p.url ?? '')})`)
        break
      case 'audio':
      case 'video':
      case 'file':
        line(`[${cap(b.type)}: ${String(p.caption || p.name || 'file')}](${String(p.url ?? '')})`)
        break
      case 'embed':
        line(`[Video: ${String(p.caption || p.url || '')}](${String(p.url ?? '')})`)
        break
      case 'pageLink': {
        const id = String(p.pageId ?? '')
        line(`[Page: ${names.page(id) ?? 'missing page'}](page:${id})`)
        break
      }
      case 'database': {
        const id = String(p.databaseId ?? '')
        line(`[Database: ${names.database(id) ?? 'missing database'}](database:${id})`)
        break
      }
      case 'toc':
        line('[Table of contents]')
        break
      case 'callout':
        out.push(`${indent}<aside>${String(p.icon ?? '💡')} ${text}${kids.length ? '' : '</aside>'}${note}`)
        if (kids.length) {
          write(kids, indent, out, names)
          out.push(`${indent}</aside>`)
        }
        out.push('')
        continue
      case 'teacherNote':
        line(`<teacher>${text}</teacher>`)
        break
      case 'table':
        table(b.content, indent, out)
        break
      case 'columnList': {
        const cols = kids.filter((c) => c?.type === 'column')
        cols.forEach((col, i) => {
          out.push(`${indent}<!-- column ${i + 1} of ${cols.length} -->`)
          write(col.children ?? [], indent, out, names)
        })
        out.push(`${indent}<!-- end columns -->`, '')
        continue
      }
      default:
        // paragraph and anything unknown
        if (text.trim() === '' && kids.length === 0) {
          out.push('')
          continue
        }
        line(text)
    }
    if (kids.length) write(kids, childIndent, out, names)
    if (b.type === 'paragraph' || !b.type) out.push('')
  }
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function colourNote(p: Record<string, unknown>): string {
  const parts: string[] = []
  if (typeof p.textColor === 'string' && p.textColor !== 'default') parts.push(`colour: ${p.textColor}`)
  if (typeof p.backgroundColor === 'string' && p.backgroundColor !== 'default' && p.backgroundColor !== 'gray') {
    parts.push(`background: ${p.backgroundColor}`)
  }
  return parts.length ? ` <!-- ${parts.join(', ')} -->` : ''
}

function table(content: unknown, indent: string, out: string[]): void {
  const rows = (content as { rows?: { cells?: unknown[] }[] } | null)?.rows ?? []
  const cells = rows.map((r) =>
    (r.cells ?? []).map((c) => {
      const nodes = Array.isArray(c) ? c : (c as { content?: unknown } | null)?.content
      return inline(nodes).replace(/\|/g, '\\|').replace(/\n/g, ' ')
    })
  )
  if (cells.length === 0) return
  const width = Math.max(...cells.map((r) => r.length))
  const pad = (r: string[]): string[] => [...r, ...Array(width - r.length).fill('')]
  out.push(`${indent}| ${pad(cells[0]).join(' | ')} |`)
  out.push(`${indent}|${' --- |'.repeat(width)}`)
  for (const r of cells.slice(1)) out.push(`${indent}| ${pad(r).join(' | ')} |`)
  out.push('')
}

/** Inline content with Markdown marks. */
export function inline(nodes: unknown): string {
  if (!Array.isArray(nodes)) return ''
  return (nodes as Inline[])
    .map((n) => {
      if (!n || typeof n !== 'object') return ''
      if (n.type === 'link') return `[${inline(n.content)}](${n.href ?? ''})`
      if (typeof n.text !== 'string') return Array.isArray(n.content) ? inline(n.content) : ''
      let t = n.text
      const s = n.styles ?? {}
      if (t.trim() === '') return t
      if (s.code) return '`' + t + '`'
      // Marks go inside surrounding spaces, or Markdown won't read them.
      const lead = t.match(/^\s*/)![0]
      const trail = t.match(/\s*$/)![0]
      t = t.trim()
      if (s.bold) t = `**${t}**`
      if (s.italic) t = `*${t}*`
      if (s.strike) t = `~~${t}~~`
      if (s.underline) t = `<u>${t}</u>`
      return lead + t + trail
    })
    .join('')
}

/** Inline content as plain text. */
export function plain(nodes: unknown): string {
  if (!Array.isArray(nodes)) return ''
  return (nodes as Inline[])
    .map((n) => (typeof n?.text === 'string' ? n.text : Array.isArray(n?.content) ? plain(n.content) : ''))
    .join('')
}

// ---- outline -----------------------------------------------------------------

/** One line per block: id, type and the start of its text, children indented. */
export function blocksToOutline(blocks: Block[], names: Names): string {
  const out: string[] = []
  const walk = (list: Block[], depth: number): void => {
    for (const b of list) {
      if (!b || typeof b !== 'object') continue
      const p = b.props ?? {}
      let text = plain(b.content)
      if (b.type === 'pageLink') text = `→ ${names.page(String(p.pageId ?? '')) ?? 'missing page'}`
      if (b.type === 'database') text = `database: ${names.database(String(p.databaseId ?? '')) ?? 'missing'}`
      if (['image', 'audio', 'video', 'file', 'embed'].includes(b.type ?? '')) text = String(p.caption || p.name || p.url || '')
      if (b.type === 'table') text = `${((b.content as { rows?: unknown[] })?.rows ?? []).length} rows`
      if (text.length > 80) text = text.slice(0, 77) + '…'
      const extra = [
        b.type === 'heading' ? `h${p.level ?? 1}` : '',
        typeof p.backgroundColor === 'string' && p.backgroundColor !== 'default' ? `bg:${p.backgroundColor}` : '',
        typeof p.textColor === 'string' && p.textColor !== 'default' ? `colour:${p.textColor}` : ''
      ]
        .filter(Boolean)
        .join(' ')
      out.push(`${'  '.repeat(depth)}${b.id ?? '(no id)'}  ${b.type ?? '?'}${extra ? ` [${extra}]` : ''}  ${text}`.trimEnd())
      if (Array.isArray(b.children)) walk(b.children, depth + 1)
    }
  }
  walk(blocks, 0)
  return out.join('\n')
}
