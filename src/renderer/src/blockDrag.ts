// Moving blocks by dragging the ⋮⋮ handle, the way Notion does it.
//
// BlockNote works out the drop spot in one place, draws the line from another
// and lets ProseMirror do the drop from a third; around columns and big images
// they disagreed (the line inside a column under an image, jumps on images).
// So plain up/down moves are done here with one simple rule, used for both the
// line and the drop:
//   over the top half of a block → above it; over the bottom half → below it;
//   inside a column, the same within that column; nested blocks likewise.
// Side-by-side drops (a block's right edge) stay with BlockNote's column code.
//
// The drag starts at the handle, left of the text. BlockNote reads "left of the
// text" as "new column on the left", so while a block is over the left margin
// the mouse is treated as if it were just inside the text column.

import { detectEdgePosition } from '@blocknote/xl-multi-column'
import type { Node as PMNode } from 'prosemirror-model'
import { SideMenuExtension } from '@blocknote/core/extensions'
import type { AppEditor } from './blocks'

interface Target {
  kind: 'line'
  refId: string
  placement: 'before' | 'after'
  /** Where to draw the line (screen coordinates). */
  y: number
  left: number
  right: number
}

const ROW = ':scope > .bn-block-outer, :scope > .bn-block-column-list'

/** Ids of the blocks being dragged (the side menu puts them in view.dragging). */
function draggedIds(editor: AppEditor): Set<string> {
  const ids = new Set<string>()
  const slice = editor.prosemirrorView?.dragging?.slice
  const walk = (node: PMNode): void => {
    if (typeof node.attrs?.id === 'string' && node.type.isInGroup('bnBlock')) ids.add(node.attrs.id)
    else node.forEach(walk)
  }
  slice?.content.forEach(walk)
  return ids
}

function ownContent(row: Element): Element {
  return row.querySelector(':scope > .bn-block > .bn-block-content') ?? row
}

/** The drop spot for the mouse at (x, y) among the rows of `group`. */
function findTarget(group: Element, x: number, y: number, dragged: Set<string>): Target | null {
  const rows = [...group.querySelectorAll(ROW)].filter((r) => !dragged.has((r as HTMLElement).dataset.id ?? ''))
  if (rows.length === 0) return null
  const rects = rows.map((r) => r.getBoundingClientRect())
  const line = (i: number, placement: 'before' | 'after'): Target => {
    const r = rects[i]
    const y =
      placement === 'before'
        ? i > 0
          ? (rects[i - 1].bottom + r.top) / 2
          : r.top - 1
        : i < rects.length - 1
          ? (r.bottom + rects[i + 1].top) / 2
          : r.bottom + 1
    return { kind: 'line', refId: (rows[i] as HTMLElement).dataset.id!, placement, y, left: r.left, right: r.right }
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const r = rects[i]
    if (y < r.top) return line(i, 'before') // in the gap above this row
    if (y > r.bottom) continue
    // Columns: inside the column under the mouse.
    if (row.matches('.bn-block-column-list')) {
      const column = [...row.querySelectorAll(':scope > .bn-block-column')].find((c) => {
        const cr = c.getBoundingClientRect()
        return x >= cr.left && x <= cr.right
      })
      const inner = column && findTarget(column, x, y, dragged)
      if (inner) return inner
      return line(i, y < (r.top + r.bottom) / 2 ? 'before' : 'after')
    }
    // Nested blocks: among the children, when the mouse is beside them.
    const children = row.querySelector(':scope > .bn-block > .bn-block-group')
    if (children && y >= children.getBoundingClientRect().top) {
      const inner = findTarget(children, x, y, dragged)
      if (inner) return inner
    }
    const own = ownContent(row).getBoundingClientRect()
    const mid = (own.top + own.bottom) / 2
    if (y < mid) return line(i, 'before')
    // Below the middle of a block with children: before its first child.
    if (children) {
      const first = children.querySelector(ROW) as HTMLElement | null
      if (first && !dragged.has(first.dataset.id ?? '')) {
        const fr = first.getBoundingClientRect()
        return { kind: 'line', refId: first.dataset.id!, placement: 'before', y: (own.bottom + fr.top) / 2, left: fr.left, right: fr.right }
      }
    }
    return line(i, 'after')
  }
  return line(rows.length - 1, 'after')
}

/** The id of the block just to the right of a ⋮⋮ handle (the one it belongs to). */
function blockBeside(handle: Element, root: HTMLElement): string | null {
  const r = handle.getBoundingClientRect()
  const y = r.top + r.height / 2
  for (const dx of [30, 60, 12]) {
    const outer = document
      .elementsFromPoint(r.right + dx, y)
      .map((el) => el.closest('.bn-block-outer'))
      .find((el): el is HTMLElement => !!el && root.contains(el))
    if (outer?.dataset.id) return outer.dataset.id
  }
  return null
}

type AnyBlock = NonNullable<ReturnType<AppEditor['getBlock']>>

/**
 * Puts `blocks` in a new column beside the block (or column) `targetId`, as
 * BlockNote's own side-by-side drop does. Returns false if nothing changed.
 */
function placeSideBySide(editor: AppEditor, blocks: AnyBlock[], targetId: string, side: 'left' | 'right'): boolean {
  const moving = new Set(blocks.map((b) => b.id))
  const contains = (b: AnyBlock, id: string): boolean => b.id === id || b.children.some((c) => contains(c as AnyBlock, id))
  if (blocks.some((b) => contains(b, targetId))) return false // beside itself
  const target = editor.getBlock(targetId)
  if (!target) return false
  const newColumn = (children: AnyBlock[]): unknown => ({ type: 'column', props: {}, children })
  editor.transact(() => {
    if (target.type === 'column') {
      // A new column in an existing row of columns.
      const list = editor.getParentBlock(target.id)
      if (!list) return
      const columns = (list.children as AnyBlock[]).map((c) => ({ ...c, children: (c.children as AnyBlock[]).filter((b) => !moving.has(b.id)) }))
      const index = columns.findIndex((c) => c.id === target.id) + (side === 'right' ? 1 : 0)
      const before = columns.slice(0, index).filter((c) => c.children.length > 0)
      const after = columns.slice(index).filter((c) => c.children.length > 0)
      const elsewhere = blocks.filter((b) => !(list.children as AnyBlock[]).some((c) => (c.children as AnyBlock[]).some((x) => x.id === b.id)))
      if (elsewhere.length > 0) editor.removeBlocks(elsewhere)
      const next = [...before, newColumn(blocks), ...after] as AnyBlock[]
      // Equal widths, as a new row of columns starts.
      for (const c of next) (c as { props: Record<string, unknown> }).props = { ...(c as { props: Record<string, unknown> }).props, width: 1 }
      if (next.length === 1) editor.replaceBlocks([list], blocks as never)
      else editor.updateBlock(list, { children: next } as never)
    } else {
      editor.removeBlocks(blocks)
      const row = side === 'left' ? [blocks, [target]] : [[target], blocks]
      editor.replaceBlocks([target], [{ type: 'columnList', children: row.map((c) => newColumn(c as AnyBlock[])) }] as never)
    }
  })
  return true
}

/** Installs the drag handling on the editor's wrapper; returns the clean-up. */
export function installBlockDrag(editor: AppEditor, root: HTMLElement): () => void {
  let blockDrag = false
  /** This block drag has had its drop. BlockNote may send a second, adjusted
   *  copy of a drop near the editor's edges; that one would insert the block
   *  again, so only the first drop of a drag counts. */
  let dropped = true
  let target: Target | null = null
  /** A side-by-side drop: beside this block (or column), on this side. */
  let edge: { id: string; side: 'left' | 'right' } | null = null
  let dragged = new Set<string>()
  const marker = document.createElement('div')
  marker.className = 'block-drop-line'

  const hide = (): void => {
    target = null
    edge = null
    marker.remove()
  }
  const finish = (): void => {
    blockDrag = false
    document.body.classList.remove('block-dragging')
    hide()
  }

  const onStart = (e: DragEvent): void => {
    const handle = (e.target as HTMLElement | null)?.closest?.('.bn-side-menu [draggable="true"]')
    blockDrag = !!handle
    if (!handle) return
    dropped = false
    // The drag is started here for the block beside the handle that was
    // grabbed. BlockNote's own start used a record of "the hovered block" that
    // could be out of date after a move (it then dragged a different block), and
    // sometimes registered nothing at all (the drop then did nothing).
    const besideHandle = blockBeside(handle, root)
    const sideMenu = editor.getExtension(SideMenuExtension)
    const view = editor.prosemirrorView
    const block = besideHandle ? editor.getBlock(besideHandle) : undefined
    if (block && sideMenu && view) {
      e.stopImmediatePropagation()
      sideMenu.blockDragStart(e, block) // selects it and fills in the drag data
      // The dragged blocks themselves (no wrapper), as BlockNote's own start
      // gives them: its side-by-side drop finds and removes them by these.
      const { from, to } = view.state.selection
      view.dragging = { slice: view.state.doc.slice(from, to), move: true }
    }
    document.body.classList.add('block-dragging')
    // view.dragging is set during this same event; read it just after.
    setTimeout(() => {
      dragged = draggedIds(editor)
    }, 0)
  }

  const onOver = (e: DragEvent): void => {
    if (!blockDrag) return
    const editorEl = root.querySelector('.bn-editor')
    const view = editor.prosemirrorView
    if (!editorEl || !view) return
    const box = editorEl.getBoundingClientRect()
    const textLeft = box.left + parseFloat(getComputedStyle(editorEl).paddingLeft || '0')
    // Over the left margin (where the handle is): as if just inside the text.
    if (e.clientX < textLeft + 12) {
      const x = textLeft + 12
      Object.defineProperty(e, 'clientX', { value: x, configurable: true })
      Object.defineProperty(e, 'pageX', { value: x + window.scrollX, configurable: true })
    }
    // A block's right edge: BlockNote's side-by-side drop (its own upright line).
    const found = detectEdgePosition(e, view, view.state)
    const edgeId = found?.node?.attrs.id as string | undefined
    if (found && found.position !== 'regular' && edgeId) {
      hide()
      edge = { id: edgeId, side: found.position }
      return
    }
    edge = null
    const group = editorEl.querySelector(':scope > .bn-block-group')
    target = group ? findTarget(group, e.clientX, e.clientY, dragged) : null
    if (!target) return hide()
    marker.style.top = `${target.y - 1.5}px`
    marker.style.left = `${target.left}px`
    marker.style.width = `${target.right - target.left}px`
    if (!marker.isConnected) document.body.appendChild(marker)
  }

  const onDrop = (e: DragEvent): void => {
    if (dropped) {
      // A second drop for the same drag (see `dropped`): ignore it.
      if (blockDrag || e.dataTransfer?.types.includes('blocknote/html')) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      return
    }
    dropped = true
    if (!blockDrag) return
    onOver(e) // the spot for this exact position
    const t = target
    const side = edge
    const ids = [...dragged]
    finish()
    e.preventDefault()
    e.stopImmediatePropagation()
    const view = editor.prosemirrorView
    if (view) view.dragging = null
    // BlockNote clears its drop line on the drop, which it doesn't get now;
    // "the drag left" clears it just the same.
    view?.dom.dispatchEvent(new DragEvent('dragleave', { bubbles: true }))
    const blocks = ids.map((id) => editor.getBlock(id)).filter((b): b is NonNullable<typeof b> => !!b)
    if (blocks.length === 0 || (!t && !side)) return
    if (side) {
      if (!placeSideBySide(editor, blocks, side.id, side.side)) return
    } else if (t) {
      editor.transact(() => {
        editor.removeBlocks(blocks)
        editor.insertBlocks(blocks, t.refId, t.placement)
      })
    }
    // The drag selected the moved block(s). Left like that, the next drag would
    // carry this old selection instead of the block whose handle is grabbed. So
    // the cursor goes into text: the moved block's end, or the nearest block
    // with text (an image can only be selected whole, which has the same effect).
    const last = blocks[blocks.length - 1]
    const hasText = (b: { content?: unknown } | undefined): boolean => Array.isArray(b?.content)
    const spot = [last, editor.getNextBlock(last.id), editor.getPrevBlock(last.id), blocks[0]].find((b) => b && hasText(b))
    if (spot) editor.setTextCursorPosition(spot.id, spot === last ? 'end' : 'start')
    // The editor reuses on-screen elements when blocks move, and the + ⋮⋮ kept
    // pointing at the old one: drawn beside one block, dragging another. Ending
    // its drag hides it, so the next hover looks everything up afresh.
    editor.getExtension(SideMenuExtension)?.blockDragEnd()
  }

  const onLeave = (e: DragEvent): void => {
    // Left the window (or the editor area for good): no line.
    if (!e.relatedTarget || !root.contains(e.relatedTarget as Node)) hide()
  }

  document.addEventListener('dragstart', onStart, true)
  document.addEventListener('dragend', finish, true)
  root.addEventListener('dragover', onOver, true)
  root.addEventListener('dragleave', onLeave, true)
  root.addEventListener('drop', onDrop, true)
  return () => {
    finish()
    document.removeEventListener('dragstart', onStart, true)
    document.removeEventListener('dragend', finish, true)
    root.removeEventListener('dragover', onOver, true)
    root.removeEventListener('dragleave', onLeave, true)
    root.removeEventListener('drop', onDrop, true)
  }
}
