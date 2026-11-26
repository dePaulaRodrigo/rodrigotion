// Precise changes to a page's blocks, by block id, for Claude's edit_blocks
// tool. Works on the saved JSON, so colours, callouts and columns that
// Markdown can't express are kept as they are.

import { randomUUID } from 'node:crypto'
import type { Block } from './markdown'

/**
 * Block types the editor knows (BlockNote's defaults plus the app's own, see
 * src/renderer/src/blocks.tsx). Keep in step when a block type is added there.
 */
export const KNOWN_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'quote',
  'bulletListItem',
  'numberedListItem',
  'checkListItem',
  'toggleListItem',
  'codeBlock',
  'table',
  'image',
  'video',
  'audio',
  'file',
  'divider',
  'callout',
  'embed',
  'teacherNote',
  'pageLink',
  'toc',
  'database',
  'columnList',
  'column'
]

/** An operation, with any Markdown already turned into blocks. */
export type BlockOp =
  | { op: 'insert'; blocks: Block[]; after?: string; before?: string; inside?: string; at?: 'start' | 'end' }
  | { op: 'replace'; id: string; blocks: Block[] }
  | { op: 'update'; id: string; type?: string; props?: Record<string, unknown>; text?: string }
  | { op: 'delete'; id: string }
  | { op: 'replace_text'; find: string; replace: string; all?: boolean }

interface Found {
  list: Block[]
  index: number
}

function find(blocks: Block[], id: string): Found | null {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b?.id === id) return { list: blocks, index: i }
    if (Array.isArray(b?.children)) {
      const f = find(b.children, id)
      if (f) return f
    }
  }
  return null
}

function need(blocks: Block[], id: string): Found {
  const f = find(blocks, id)
  if (!f) throw new Error(`No block with id ${id} on this page. Read the page with format "outline" to see the ids.`)
  return f
}

/** Checks new blocks and gives every block (and child) an id. */
export function prepareBlocks(blocks: unknown): Block[] {
  if (!Array.isArray(blocks)) throw new Error('blocks must be a list.')
  const fix = (b: unknown): Block => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('Each block must be an object.')
    const block = { ...(b as Block) }
    if (typeof block.type !== 'string' || !KNOWN_BLOCK_TYPES.includes(block.type)) {
      throw new Error(`Unknown block type "${String(block.type)}". Known: ${KNOWN_BLOCK_TYPES.join(', ')}.`)
    }
    block.id = typeof block.id === 'string' && block.id ? block.id : randomUUID()
    if (block.props !== undefined && (typeof block.props !== 'object' || Array.isArray(block.props))) throw new Error('props must be an object.')
    if (typeof block.content === 'string') block.content = textContent(block.content)
    block.children = Array.isArray(block.children) ? block.children.map(fix) : []
    return block
  }
  return blocks.map(fix)
}

function textContent(text: string): unknown[] {
  return text ? [{ type: 'text', text, styles: {} }] : []
}

function allIds(blocks: Block[], into = new Set<string>()): Set<string> {
  for (const b of blocks) {
    if (b?.id) into.add(b.id)
    if (Array.isArray(b?.children)) allIds(b.children, into)
  }
  return into
}

/** New blocks must not reuse ids already on the page. */
function freshIds(blocks: Block[], taken: Set<string>): Block[] {
  const walk = (b: Block): Block => {
    const id = b.id && !taken.has(b.id) ? b.id : randomUUID()
    taken.add(id)
    return { ...b, id, children: (b.children ?? []).map(walk) }
  }
  return blocks.map(walk)
}

/**
 * Applies the operations in order and returns the new blocks and a summary.
 * Throws (changing nothing) if any operation can't be done.
 */
export function applyOps(current: Block[], ops: BlockOp[]): { blocks: Block[]; summary: string[] } {
  const blocks = JSON.parse(JSON.stringify(current)) as Block[]
  const summary: string[] = []
  for (const [n, op] of ops.entries()) {
    const where = `Operation ${n + 1} (${op.op})`
    try {
      switch (op.op) {
        case 'insert': {
          const items = freshIds(prepareBlocks(op.blocks), allIds(blocks))
          if (op.after) {
            const f = need(blocks, op.after)
            f.list.splice(f.index + 1, 0, ...items)
          } else if (op.before) {
            const f = need(blocks, op.before)
            f.list.splice(f.index, 0, ...items)
          } else if (op.inside) {
            const f = need(blocks, op.inside)
            const parent = f.list[f.index]
            parent.children = [...(parent.children ?? []), ...items]
          } else if (op.at === 'start') blocks.unshift(...items)
          else blocks.push(...items)
          summary.push(`inserted ${items.length} block${items.length === 1 ? '' : 's'}`)
          break
        }
        case 'replace': {
          const f = need(blocks, op.id)
          const taken = allIds(blocks)
          taken.delete(op.id)
          const items = freshIds(prepareBlocks(op.blocks), taken)
          f.list.splice(f.index, 1, ...items)
          summary.push(`replaced 1 block with ${items.length}`)
          break
        }
        case 'update': {
          const f = need(blocks, op.id)
          const b = f.list[f.index]
          if (op.type !== undefined) {
            if (!KNOWN_BLOCK_TYPES.includes(op.type)) throw new Error(`Unknown block type "${op.type}".`)
            b.type = op.type
          }
          if (op.props !== undefined) {
            if (typeof op.props !== 'object' || op.props === null || Array.isArray(op.props)) throw new Error('props must be an object.')
            b.props = { ...(b.props ?? {}), ...op.props }
          }
          if (op.text !== undefined) b.content = textContent(op.text)
          summary.push('updated 1 block')
          break
        }
        case 'delete': {
          const f = need(blocks, op.id)
          f.list.splice(f.index, 1)
          summary.push('deleted 1 block')
          break
        }
        case 'replace_text': {
          if (!op.find) throw new Error('find must not be empty.')
          const count = replaceText(blocks, op.find, op.replace ?? '', op.all ?? false)
          if (count === 0) throw new Error(`"${op.find}" was not found (text split across bold/italic parts can't be matched; use update or replace instead).`)
          summary.push(`replaced text ${count} time${count === 1 ? '' : 's'}`)
          break
        }
        default:
          throw new Error(`Unknown operation "${(op as { op?: string }).op}".`)
      }
    } catch (e) {
      throw new Error(`${where}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return { blocks, summary }
}

function replaceText(blocks: Block[], find: string, replace: string, all: boolean): number {
  let count = 0
  const inNodes = (nodes: unknown): void => {
    if (!Array.isArray(nodes)) return
    for (const n of nodes as { text?: unknown; content?: unknown }[]) {
      if (!all && count > 0) return
      if (n && typeof n.text === 'string' && n.text.includes(find)) {
        if (all) {
          count += n.text.split(find).length - 1
          n.text = n.text.split(find).join(replace)
        } else {
          n.text = n.text.replace(find, () => replace)
          count++
        }
      } else if (n && Array.isArray(n.content)) inNodes(n.content)
    }
  }
  const walk = (list: Block[]): void => {
    for (const b of list) {
      if (!all && count > 0) return
      const c = b?.content
      if (Array.isArray(c)) inNodes(c)
      else if (c && typeof c === 'object' && (c as { type?: string }).type === 'tableContent') {
        for (const row of (c as { rows?: { cells?: unknown[] }[] }).rows ?? []) {
          for (const cell of row.cells ?? []) inNodes(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content)
        }
      }
      if (Array.isArray(b?.children)) walk(b.children)
    }
  }
  walk(blocks)
  return count
}
