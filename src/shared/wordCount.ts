// Counting the words on a page (the counter at its bottom right). Works on the
// editor's blocks: text in paragraphs, headings, lists, callouts, columns,
// toggles and table cells. Databases and pictures have no words of their own.

/** Words in a piece of text: runs of letters or digits, with ' ’ - inside ("don't", "bem-vindo"). */
export function wordsIn(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0
}

interface InlineLike {
  type?: string
  text?: string
  content?: unknown
}

/** A block's text. Pieces of one line join as they are ("wo" + "rd" in two
 * styles is one word); table cells are kept apart. */
function inlineText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) {
    // A table: { type: 'tableContent', rows: [{ cells: [...] }] }
    const rows = (content as { rows?: { cells?: unknown[] }[] } | null)?.rows
    if (!Array.isArray(rows)) return ''
    return rows
      .flatMap((row) => (row.cells ?? []).map((cell) => inlineText(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content)))
      .join(' ')
  }
  return (content as InlineLike[])
    .map((node) => (typeof node === 'string' ? node : typeof node?.text === 'string' ? node.text : node?.content !== undefined ? inlineText(node.content) : ''))
    .join('')
}

/** The words in a list of editor blocks (and their nested blocks). */
export function countWords(blocks: unknown): number {
  if (!Array.isArray(blocks)) return 0
  let total = 0
  for (const b of blocks as { content?: unknown; children?: unknown }[]) {
    total += wordsIn(inlineText(b?.content))
    total += countWords(b?.children)
  }
  return total
}
