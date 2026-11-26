// The page body: a Notion-style block editor (BlockNote). Type "/" for blocks,
// drag the handle to move one, Markdown shortcuts work. The formatting toolbar
// opens on right-click (or Ctrl+.), never just because text is selected —
// unless settings say otherwise.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { filterSuggestionItems, type PartialBlock } from '@blocknote/core'
import { FormattingToolbar, SuggestionMenuController, useCreateBlockNote } from '@blocknote/react'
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

  // ---- right-click toolbar ------------------------------------------------
  const [toolbar, setToolbar] = useState<{ x: number; y: number } | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (props.toolbarOn === 'selection') return
    const root = wrapper.current
    if (!root) return
    const onContext = (e: MouseEvent): void => {
      if (props.toolbarOn !== 'rightclick') return
      if (!(e.target as HTMLElement).closest('.bn-editor')) return
      e.preventDefault()
      setToolbar({ x: e.clientX, y: e.clientY })
    }
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key === '.') {
        const sel = window.getSelection()
        if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return
        e.preventDefault()
        const r = sel.getRangeAt(0).getBoundingClientRect()
        setToolbar({ x: r.left, y: r.bottom + 8 })
      }
    }
    root.addEventListener('contextmenu', onContext)
    window.addEventListener('keydown', onKey)
    return () => {
      root.removeEventListener('contextmenu', onContext)
      window.removeEventListener('keydown', onKey)
    }
  }, [props.toolbarOn])

  useEffect(() => {
    if (!toolbar) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement
      // Clicks in the toolbar or in its pop-up menus (colours, links) keep it open.
      if (toolbarRef.current?.contains(target) || target.closest('.bn-menu-dropdown, .mantine-Popover-dropdown, .mantine-Menu-dropdown')) return
      setToolbar(null)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' || (!e.ctrlKey && !e.metaKey && e.key.length === 1)) setToolbar(null)
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [toolbar])

  // Keep the toolbar inside the window.
  const [toolbarPos, setToolbarPos] = useState<{ left: number; top: number } | null>(null)
  useEffect(() => {
    if (!toolbar) return setToolbarPos(null)
    const el = toolbarRef.current
    const w = el?.offsetWidth ?? 420
    const h = el?.offsetHeight ?? 40
    setToolbarPos({
      left: Math.max(8, Math.min(toolbar.x, window.innerWidth - w - 8)),
      top: Math.max(8, Math.min(toolbar.y + 6, window.innerHeight - h - 8))
    })
  }, [toolbar])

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
        {toolbar && (
          <div
            ref={toolbarRef}
            className="context-toolbar"
            style={toolbarPos ?? { left: toolbar.x, top: toolbar.y + 6, visibility: 'hidden' }}
          >
            <FormattingToolbar />
          </div>
        )}
      </BlockNoteView>
    </div>
  )
})
