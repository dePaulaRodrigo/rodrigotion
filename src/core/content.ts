// Reading the editor's saved blocks (BlockNote JSON) without the editor:
// plain text for search, statistics and, later, the Claude connector.

interface InlineNode {
  type?: string
  text?: string
  content?: unknown
}

interface BlockNode {
  type?: string
  content?: unknown
  children?: BlockNode[]
  props?: Record<string, unknown>
}

/** Plain text of a page's blocks, one line per block. Bad JSON gives ''. */
export function extractText(json: string | null): string {
  if (!json) return ''
  let blocks: unknown
  try {
    blocks = JSON.parse(json)
  } catch {
    return ''
  }
  if (!Array.isArray(blocks)) return ''
  const lines: string[] = []
  walk(blocks as BlockNode[], lines)
  return lines.filter((l) => l.trim() !== '').join('\n')
}

function walk(blocks: BlockNode[], lines: string[]): void {
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const content = block.content
    if (Array.isArray(content)) {
      lines.push(inlineText(content))
    } else if (content && typeof content === 'object' && (content as { type?: string }).type === 'tableContent') {
      const rows = (content as { rows?: { cells?: unknown[] }[] }).rows ?? []
      for (const row of rows) {
        const cells = (row.cells ?? []).map((cell) => {
          // A cell is either inline content directly or { content: [...] }.
          if (Array.isArray(cell)) return inlineText(cell)
          if (cell && typeof cell === 'object') return inlineText((cell as { content?: unknown }).content)
          return ''
        })
        lines.push(cells.join(' | '))
      }
    }
    const caption = block.props?.caption
    if (typeof caption === 'string' && caption) lines.push(caption)
    if (Array.isArray(block.children)) walk(block.children, lines)
  }
}

function inlineText(nodes: unknown): string {
  if (!Array.isArray(nodes)) return ''
  return nodes
    .map((n: InlineNode) => {
      if (!n || typeof n !== 'object') return ''
      if (typeof n.text === 'string') return n.text
      if (Array.isArray(n.content)) return inlineText(n.content)
      return ''
    })
    .join('')
}

/** Lower-case without accents, so "licao" finds "Lição". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function wordCount(text: string): number {
  const words = text.match(/[\p{L}\p{N}'’-]+/gu)
  return words ? words.length : 0
}
