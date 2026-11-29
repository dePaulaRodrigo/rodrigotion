// The page body: a Notion-style block editor (BlockNote). Type "/" for blocks,
// drag the handle to move one, Markdown shortcuts work. The formatting toolbar
// box (formatting, turn into, colours) opens on right-click, on a click on
// already-selected text, or with Ctrl+. — never just because text is selected —
// unless settings say otherwise.

import { countWords, wordsIn } from '@shared/wordCount'
import { outlineOf, type OutlineHeading } from './PageOutline'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { filterSuggestionItems, type PartialBlock } from '@blocknote/core'
import { SideMenuController, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import { offset, type OffsetOptions } from '@floating-ui/react'
import { BlockMenu } from './BlockMenu'
import { Menu } from './Menu'
import { CROP_SHAPES, CropDialog, type CropShape } from './CropDialog'
import { Circle, RectangleHorizontal, RectangleVertical, Square } from 'lucide-react'
import { BlockNoteView } from '@blocknote/mantine'
import '@blocknote/mantine/style.css'
import { api, errorMessage } from '../api'
import { editorOptions, linkedViewItems, schema, slashMenuItems } from '../blocks'
import { installBlockDrag } from '../blockDrag'

const SAVE_DELAY = 400
/** Even while typing non-stop, save at least this often. */
const SAVE_AT_LEAST_EVERY = 2000

export interface EditorHandle {
  /** Puts the cursor at the start of the page body. */
  focusStart: () => void
  /** Saves now if there are unsaved changes. */
  flush: () => Promise<void>
}

interface Props {
  pageId: string
  initialContent: string | null
  theme: 'light' | 'dark'
  toolbarOn: 'rightclick' | 'shortcut' | 'selection'
  editable: boolean
  onError: (message: string) => void
  /** Words on the page, and in the selection (0 when nothing is selected). */
  onWordCount?: (total: number, selected: number) => void
  /** The page's headings, for the outline at the right (after typing pauses). */
  onOutline?: (headings: OutlineHeading[]) => void
}

/**
 * Where the + and ⋮⋮ sit beside a block: centred on its first line of text.
 * BlockNote nudges them down by fixed amounts made for its own (larger)
 * heading sizes, which put them too low beside ours.
 */
const sideMenuOffset: OffsetOptions = ({ elements, rects }) => {
  // BlockNote hands floating-ui a stand-in whose contextElement is the block.
  const ref = elements.reference as Element | { contextElement?: Element }
  const block = ref instanceof Element ? ref : ref.contextElement
  if (!block) return 0
  // In the 2nd or 3rd column the gap to the column on the left is narrow:
  // only the ⋮⋮ is shown there, right against the block (styles.css).
  const column = block.closest('.bn-block-column')
  elements.floating.dataset.inColumn = column && column.previousElementSibling ? 'true' : 'false'
  const content = block.querySelector<HTMLElement>('.bn-block-content')
  const text = content?.querySelector('.bn-inline-content')
  if (!content || !text) {
    // Images, files, tables: BlockNote's own small nudges.
    const type = content?.dataset.contentType
    const crossAxis = type === 'audio' || type === 'table' ? 15 : type === 'file' ? 4 : content?.querySelector('.bn-add-file-button') ? 12 : 0
    return { crossAxis }
  }
  const range = document.createRange()
  range.selectNodeContents(text)
  const line = [...range.getClientRects()].find((r) => r.height > 0) ?? text.getBoundingClientRect()
  const top = block.getBoundingClientRect().top
  return { crossAxis: Math.round(line.top + line.height / 2 - top - rects.floating.height / 2) }
}
const SIDE_MENU_OPTIONS = { useFloatingOptions: { middleware: [offset(sideMenuOffset)] } }

type AppPartialBlock = PartialBlock<typeof schema.blockSchema, typeof schema.inlineContentSchema, typeof schema.styleSchema>

function parse(json: string | null): AppPartialBlock[] | undefined {
  if (!json) return undefined
  try {
    const blocks = JSON.parse(json) as AppPartialBlock[]
    return Array.isArray(blocks) && blocks.length > 0 ? blocks : undefined
  } catch {
    return undefined
  }
}

export const Editor = forwardRef<EditorHandle, Props>(function Editor(props, ref) {
  const { pageId, onError } = props
  const editor = useCreateBlockNote({
    schema,
    ...editorOptions,
    initialContent: parse(props.initialContent),
    tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true },
    uploadFile: async (file: File) => {
      const data = new Uint8Array(await file.arrayBuffer())
      const stored = await api.uploadFile(file.name, data, pageId)
      return stored.url
    }
  })

  // The word counter: recounted shortly after typing stops, and when the
  // selection changes (for "12 of 340 words").
  const countTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onWordCount = useRef(props.onWordCount)
  onWordCount.current = props.onWordCount
  const words = useRef({ total: 0, selected: 0 })
  const report = (): void => onWordCount.current?.(words.current.total, words.current.selected)
  const onOutline = useRef(props.onOutline)
  onOutline.current = props.onOutline
  const recount = (): void => {
    words.current.total = countWords(editor.document)
    report()
    onOutline.current?.(outlineOf(editor.document))
  }
  const recountSoon = (): void => {
    if (countTimer.current) clearTimeout(countTimer.current)
    countTimer.current = setTimeout(recount, 300)
  }
  const recountSelection = (): void => {
    let selected = 0
    try {
      selected = editor.getSelectedText() ? wordsIn(editor.getSelectedText()) : 0
    } catch {
      selected = 0
    }
    if (selected !== words.current.selected) {
      words.current.selected = selected
      report()
    }
  }
  useEffect(() => {
    recount()
    return () => {
      if (countTimer.current) clearTimeout(countTimer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  useImperativeHandle(ref, () => ({
    focusStart: () => {
      const first = editor.document[0]
      if (first) editor.setTextCursorPosition(first, 'start')
      editor.focus()
    },
    flush: () => save.current()
  }))

  // ---- saving -------------------------------------------------------------
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirty = useRef(false)
  const dirtySince = useRef(0)

  const save = useRef((): Promise<void> => Promise.resolve())
  save.current = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!dirty.current) return Promise.resolve()
    dirty.current = false
    return api.savePageContent(pageId, JSON.stringify(editor.document)).catch((e) => {
      // Not saved (e.g. the disk is full): keep the changes marked unsaved so
      // the next save, or leaving the page, tries again.
      dirty.current = true
      onError(`Not saved: ${errorMessage(e)}`)
    })
  }

  useEffect(() => {
    const flush = (): void => void save.current()
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush() // leaving the page: save, then let history record the session
      void api.endEditingSession(pageId)
    }
  }, [])

  // ---- the block box (formatting, turn into, colours) ----------------------
  // While the box acts on a whole block, that block gets Notion's blue highlight.
  const pickedId = useRef<string | null>(null)
  // Opens on right-click, or on a click on text that is already selected.
  const [menu, setMenu] = useState<{ x: number; y: number; blockId?: string } | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)

  // ---- right-click on a picture: crop it ------------------------------------
  const [imageMenu, setImageMenu] = useState<{ x: number; y: number; blockId: string; src: string } | null>(null)
  const [cropping, setCropping] = useState<{ blockId: string; src: string; shape: CropShape } | null>(null)
  useEffect(() => {
    const root = wrapper.current
    if (!root || !props.editable) return
    const onContext = (e: MouseEvent): void => {
      const img = (e.target as HTMLElement).closest?.('.bn-block-content[data-content-type="image"] img') as HTMLImageElement | null
      const blockId = (img?.closest('.bn-block-outer') as HTMLElement | null)?.dataset.id
      if (!img || !blockId || !img.currentSrc) return
      e.preventDefault()
      e.stopPropagation() // not the text box
      setImageMenu({ x: e.clientX, y: e.clientY, blockId, src: img.currentSrc })
    }
    root.addEventListener('contextmenu', onContext, true)
    return () => root.removeEventListener('contextmenu', onContext, true)
  }, [props.editable])
  const cropped = async (data: Uint8Array, ext: 'png' | 'jpg', shape: CropShape): Promise<void> => {
    const c = cropping
    setCropping(null)
    if (!c) return
    try {
      const stored = await api.uploadFile(`cropped-${shape}.${ext}`, data, pageId)
      editor.updateBlock(c.blockId, { props: { url: stored.url } } as never)
      void api.logEvent('image_crop', pageId, { shape, bytes: data.length })
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  useEffect(() => {
    if (props.toolbarOn === 'selection' || !props.editable) return
    const root = wrapper.current
    if (!root) return
    const inEditor = (e: MouseEvent): boolean => !!(e.target as HTMLElement).closest('.bn-editor')
    const onContext = (e: MouseEvent): void => {
      if (props.toolbarOn !== 'rightclick' || !inEditor(e)) return
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY })
    }
    const onDown = (e: MouseEvent): void => {
      if (props.toolbarOn !== 'rightclick' || e.button !== 0 || e.shiftKey || !inEditor(e)) return
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
      // Was the click on the highlighted text itself?
      const hit = [...sel.getRangeAt(0).getClientRects()].some(
        (r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      )
      if (!hit) return
      e.preventDefault() // keep the selection
      setMenu({ x: e.clientX, y: e.clientY })
    }
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        const sel = window.getSelection()
        if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return
        e.preventDefault()
        const r = sel.getRangeAt(0).getBoundingClientRect()
        setMenu({ x: r.left, y: r.bottom + 4 })
      }
    }
    // A click on a block's drag handle (⋮⋮) opens the box for that whole block,
    // instead of BlockNote's own small menu. Dragging still moves the block.
    const onHandleClick = (e: MouseEvent): void => {
      const handle = (e.target as HTMLElement).closest('.bn-side-menu [draggable="true"]')
      if (!handle) return
      e.stopPropagation()
      e.preventDefault()
      const r = handle.getBoundingClientRect()
      const content = root.querySelector('.bn-editor')?.getBoundingClientRect()
      const x = (content?.left ?? r.right) + 60
      const blockEl = document
        .elementsFromPoint(x, r.top + r.height / 2)
        .map((el) => el.closest('.bn-block-outer[data-id]'))
        .find(Boolean) as HTMLElement | undefined
      const id = blockEl?.dataset.id
      if (id) setMenu({ x: r.left, y: r.bottom, blockId: id })
    }
    root.addEventListener('click', onHandleClick, true)
    root.addEventListener('contextmenu', onContext)
    root.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      root.removeEventListener('click', onHandleClick, true)
      root.removeEventListener('contextmenu', onContext)
      root.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [props.toolbarOn, props.editable])

  // ---- selecting by dragging into the margins ------------------------------
  // Left alone, a drag that leaves the text column makes the browser pick the
  // start (or end) of the whole editor, so the selection jumps to the top of
  // the page. While the mouse is outside the column we take over and stop the
  // selection at the start (or end) of the line under the mouse, as Notion does.
  useEffect(() => {
    const root = wrapper.current
    if (!root) return
    let dragging = false
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      dragging = e.button === 0 && !!t.closest('.bn-editor') && !t.closest('.bn-side-menu, [draggable="true"]')
    }
    const onUp = (): void => {
      dragging = false
    }
    const onMove = (e: MouseEvent): void => {
      if (!dragging || !(e.buttons & 1)) return
      const editorEl = root.querySelector('.bn-editor')
      if (!editorEl) return
      const box = editorEl.getBoundingClientRect()
      if (e.clientY < box.top || e.clientY > box.bottom) return // above or below: the browser does fine
      // The line under the mouse: look along the middle of the editor at this
      // height (and a little above and below, for the gaps between blocks).
      const lineAt = (y: number): HTMLElement | undefined =>
        document
          .elementsFromPoint(box.left + box.width / 2, y)
          .map((el) => el.closest('.bn-block-content')?.querySelector<HTMLElement>('.bn-inline-content'))
          .find((el): el is HTMLElement => !!el && editorEl.contains(el))
      let line: HTMLElement | undefined
      let y = e.clientY
      for (const dy of [0, -4, 4, -8, 8, -12, 12]) {
        line = lineAt(e.clientY + dy)
        if (line) {
          y = e.clientY + dy
          break
        }
      }
      if (!line) return
      const r = line.getBoundingClientRect()
      const left = e.clientX < r.left
      const right = e.clientX > r.right
      if (!left && !right) return
      const sel = window.getSelection()
      const caret = document.caretRangeFromPoint(left ? r.left + 1 : r.right - 1, Math.min(Math.max(y, r.top + 1), r.bottom - 1))
      if (!sel || !caret || sel.rangeCount === 0 || !line.contains(caret.startContainer)) return
      e.preventDefault() // keeps the browser from moving the selection itself
      sel.extend(caret.startContainer, caret.startOffset)
    }
    root.addEventListener('mousedown', onDown, true)
    window.addEventListener('mousemove', onMove, true)
    window.addEventListener('mouseup', onUp, true)
    return () => {
      root.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('mouseup', onUp, true)
    }
  }, [])

  // ---- dragging a block (blockDrag.ts) --------------------------------------
  useEffect(() => {
    const root = wrapper.current
    if (!root) return
    return installBlockDrag(editor, root)
  }, [editor])

  useEffect(() => {
    const root = wrapper.current
    const id = menu?.blockId ?? null
    if (pickedId.current) root?.querySelector(`.bn-block-outer[data-id="${pickedId.current}"]`)?.classList.remove('block-picked')
    if (id) root?.querySelector(`.bn-block-outer[data-id="${id}"]`)?.classList.add('block-picked')
    pickedId.current = id
  }, [menu])

  return (
    <div className="editor-wrap" ref={wrapper}>
      <BlockNoteView
        editor={editor}
        theme={props.theme}
        editable={props.editable}
        formattingToolbar={props.toolbarOn === 'selection'}
        slashMenu={false}
        sideMenu={false}
        onSelectionChange={recountSelection}
        onChange={() => {
          recountSoon()
          if (!dirty.current) dirtySince.current = Date.now()
          dirty.current = true
          if (timer.current) clearTimeout(timer.current)
          if (Date.now() - dirtySince.current > SAVE_AT_LEAST_EVERY) void save.current()
          else timer.current = setTimeout(() => void save.current(), SAVE_DELAY)
        }}
      >
        <SideMenuController floatingUIOptions={SIDE_MENU_OPTIONS} />
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) => filterSuggestionItems([...slashMenuItems(editor), ...(await linkedViewItems(editor, query))], query)}
        />
        {menu && <BlockMenu editor={editor} x={menu.x} y={menu.y} blockId={menu.blockId} onClose={() => setMenu(null)} />}
      </BlockNoteView>
      {imageMenu && (
        <Menu
          x={imageMenu.x}
          y={imageMenu.y}
          header={<div className="menu-header">Crop</div>}
          items={CROP_SHAPES.map((s) => ({
            label: s.label,
            icon: { 'a4-landscape': <RectangleHorizontal size={16} strokeWidth={1.75} />, 'a4-portrait': <RectangleVertical size={16} strokeWidth={1.75} />, square: <Square size={16} strokeWidth={1.75} />, circle: <Circle size={16} strokeWidth={1.75} /> }[s.value],
            onClick: () => setCropping({ blockId: imageMenu.blockId, src: imageMenu.src, shape: s.value })
          }))}
          onClose={() => setImageMenu(null)}
        />
      )}
      {cropping && <CropDialog src={cropping.src} shape={cropping.shape} onCancel={() => setCropping(null)} onDone={(d, ext, shape) => void cropped(d, ext, shape)} onError={(m) => { setCropping(null); onError(m) }} />}
    </div>
  )
})
