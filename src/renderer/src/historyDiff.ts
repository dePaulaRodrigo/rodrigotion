// Compares two saved versions of a page (BlockNote JSON) block by block, and
// changed blocks word by word, for the history panel.

export interface FlatBlock {
  id: string
  type: string
  level: number
  depth: number
  text: string
}

export type Piece = { text: string; kind: 'same' | 'added' | 'removed' }

export interface DiffLine {
  block: FlatBlock
  status: 'same' | 'added' | 'removed' | 'changed'
  pieces: Piece[]
}

interface RawBlock {
  id?: string
  type?: string
  props?: Record<string, unknown>
  content?: unknown
  children?: RawBlock[]
}

export function flatten(json: string | null): FlatBlock[] {
  if (!json) return []
  let blocks: unknown
  try {
    blocks = JSON.parse(json)
  } catch {
    return []
  }
  const out: FlatBlock[] = []
  const walk = (list: RawBlock[], depth: number): void => {
    list.forEach((b, i) => {
      if (!b || typeof b !== 'object') return
      out.push({
        id: b.id ?? `${depth}-${i}-${out.length}`,
        type: b.type ?? 'paragraph',
        level: typeof b.props?.level === 'number' ? b.props.level : 0,
        depth,
        text: blockText(b)
      })
      if (Array.isArray(b.children)) walk(b.children, depth + 1)
    })
  }
  if (Array.isArray(blocks)) walk(blocks as RawBlock[], 0)
  return out
}

function inline(nodes: unknown): string {
  if (!Array.isArray(nodes)) return ''
  return nodes
    .map((n: { text?: string; content?: unknown }) =>
      typeof n?.text === 'string' ? n.text : Array.isArray(n?.content) ? inline(n.content) : ''
    )
    .join('')
}

function blockText(b: RawBlock): string {
  if (Array.isArray(b.content)) return inline(b.content)
  const c = b.content as { type?: string; rows?: { cells?: unknown[] }[] } | undefined
  if (c?.type === 'tableContent') {
    return (c.rows ?? [])
      .map((r) =>
        (r.cells ?? [])
          .map((cell) => (Array.isArray(cell) ? inline(cell) : inline((cell as { content?: unknown })?.content)))
          .join(' | ')
      )
      .join('\n')
  }
  const p = b.props ?? {}
  if (typeof p.url === 'string' && p.url) return `[${b.type}] ${p.name || p.url}`
  return ''
}

/** Longest common subsequence pairs between two lists, by key. */
function lcs<T>(a: T[], b: T[], key: (x: T) => string): [number, number][] {
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = key(a[i]) === key(b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const pairs: [number, number][] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) {
      pairs.push([i, j])
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  return pairs
}

export function wordDiff(before: string, after: string): Piece[] {
  const a = before.split(/(\s+)/).filter((t) => t !== '')
  const b = after.split(/(\s+)/).filter((t) => t !== '')
  if (a.length * b.length > 250_000) {
    return [
      { text: before, kind: 'removed' },
      { text: after, kind: 'added' }
    ]
  }
  const pairs = lcs(a, b, (x) => x)
  const out: Piece[] = []
  const push = (text: string, kind: Piece['kind']): void => {
    const last = out[out.length - 1]
    if (last && last.kind === kind) last.text += text
    else out.push({ text, kind })
  }
  let i = 0
  let j = 0
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    while (i < pi) push(a[i++], 'removed')
    while (j < pj) push(b[j++], 'added')
    if (pi < a.length) push(a[pi], 'same')
    i = pi + 1
    j = pj + 1
  }
  return out
}

/** The version `after`, with what changed since `before` marked. */
export function diffVersions(before: string | null, after: string | null): DiffLine[] {
  const a = flatten(before)
  const b = flatten(after)
  if (before === null) return b.map((block) => ({ block, status: 'same', pieces: [{ text: block.text, kind: 'same' }] }))
  const pairs = lcs(a, b, (x) => x.id)
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    while (i < pi) {
      const block = a[i++]
      lines.push({ block, status: 'removed', pieces: [{ text: block.text, kind: 'removed' }] })
    }
    while (j < pj) {
      const block = b[j++]
      lines.push({ block, status: 'added', pieces: [{ text: block.text, kind: 'added' }] })
    }
    if (pi < a.length) {
      const old = a[pi]
      const now = b[pj]
      const changed = old.text !== now.text || old.type !== now.type || old.level !== now.level
      lines.push({
        block: now,
        status: changed ? 'changed' : 'same',
        pieces: old.text === now.text ? [{ text: now.text, kind: 'same' }] : wordDiff(old.text, now.text)
      })
    }
    i = pi + 1
    j = pj + 1
  }
  return lines
}
