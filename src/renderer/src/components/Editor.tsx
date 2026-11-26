// The page body: a Notion-style block editor (BlockNote). Type "/" for blocks,
// drag the handle to move one, Markdown shortcuts work. The formatting toolbar
// box (formatting, turn into, colours) opens on right-click, on a click on
// already-selected text, or with Ctrl+. — never just because text is selected —
// unless settings say otherwise.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { filterSuggestionItems, type PartialBlock } from '@blocknote/core'
import { SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
import { BlockMenu } from './BlockMenu'
import { BlockNoteView } from '@blocknote/mantine'
import '@blocknote/mantine/style.css'
import { api, errorMessage } from '../api'
import { editorOptions, schema, slashMenuItems } from '../blocks'

const SAVE_DELAY = 400
/** Even while typing non-stop, save at least this often. */
const SAVE_AT_LEAST_EVERY = 2000

export interface EditorHandle {
  /** Puts the cursor at the start of the page body. */
  focusStart: () => void
  /** Saves now if there are unsaved changes. */
  flush: () => void
}

interface Props {
  pageId: string
  initialContent: string | null
  theme: 'light' | 'dark'
  toolbarOn: 'rightclick' | 'shortcut' | 'selection'
  /** false in presentation mode: nothing can move while teaching. */
  editable: boolean
  onError: (message: string) => void
}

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

  const save = useRef(() => {})
  save.current = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!dirty.current) return
    dirty.current = false
    api.savePageContent(pageId, JSON.stringify(editor.document)).catch((e) => onError(errorMessage(e)))
  }

  useEffect(() => {
    const flush = (): void => save.current()
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush() // leaving the page: save, then let history record the session
      void api.endEditingSession(pageId)
    }
  }, [])

  // ---- the block box (formatting, turn into, colours) ----------------------
  // Opens on right-click, or on a click on text that is already selected.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)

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
    root.addEventListener('contextmenu', onContext)
    root.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      root.removeEventListener('contextmenu', onContext)
      root.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [props.toolbarOn, props.editable])

  return (
    <div className="editor-wrap" ref={wrapper}>
      <BlockNoteView
        editor={editor}
        theme={props.theme}
        editable={props.editable}
        formattingToolbar={props.toolbarOn === 'selection'}
        slashMenu={false}
        onChange={() => {
          if (!dirty.current) dirtySince.current = Date.now()
          dirty.current = true
          if (timer.current) clearTimeout(timer.current)
          if (Date.now() - dirtySince.current > SAVE_AT_LEAST_EVERY) save.current()
          else timer.current = setTimeout(() => save.current(), SAVE_DELAY)
        }}
      >
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) => filterSuggestionItems(slashMenuItems(editor), query)}
        />
        {menu && <BlockMenu editor={editor} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
      </BlockNoteView>
    </div>
  )
})
