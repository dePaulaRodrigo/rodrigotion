// The box that opens on right-click, or when you click on text you've already
// selected: formatting, "Turn into", text colour and block background colour.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppEditor } from '../blocks'
import { ChevronRight, Copy, Palette, Repeat2, Trash2 } from '../icons'

interface Props {
  editor: AppEditor
  x: number
  y: number
  onClose: () => void
  /** Opened from a block's drag handle: act on this whole block. */
  blockId?: string
}

type Partial = { type: string; props?: Record<string, unknown> }

const TURN_INTO: { label: string; icon: string; to: Partial }[] = [
  { label: 'Text', icon: 'T', to: { type: 'paragraph' } },
  { label: 'Heading 1', icon: 'H1', to: { type: 'heading', props: { level: 1, isToggleable: false } } },
  { label: 'Heading 2', icon: 'H2', to: { type: 'heading', props: { level: 2, isToggleable: false } } },
  { label: 'Heading 3', icon: 'H3', to: { type: 'heading', props: { level: 3, isToggleable: false } } },
  { label: 'Bulleted list', icon: '•', to: { type: 'bulletListItem' } },
  { label: 'Numbered list', icon: '1.', to: { type: 'numberedListItem' } },
  { label: 'To-do list', icon: '☑', to: { type: 'checkListItem' } },
  { label: 'Toggle list', icon: '▸', to: { type: 'toggleListItem' } },
  { label: 'Toggle heading 1', icon: '▸H1', to: { type: 'heading', props: { level: 1, isToggleable: true } } },
  { label: 'Toggle heading 2', icon: '▸H2', to: { type: 'heading', props: { level: 2, isToggleable: true } } },
  { label: 'Toggle heading 3', icon: '▸H3', to: { type: 'heading', props: { level: 3, isToggleable: true } } },
  { label: 'Quote', icon: '❝', to: { type: 'quote' } },
  { label: 'Callout', icon: '💡', to: { type: 'callout' } },
  { label: 'Teacher only', icon: '🍎', to: { type: 'teacherNote' } },
  { label: 'Code', icon: '</>', to: { type: 'codeBlock' } }
]

const COLORS: [string, string][] = [
  ['default', 'Default'],
  ['gray', 'Gray'],
  ['brown', 'Brown'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['purple', 'Purple'],
  ['pink', 'Pink'],
  ['red', 'Red']
]

/** Blocks the box acts on: every block touched by the selection, or the one with the cursor. */
function targetBlocks(editor: AppEditor, blockId?: string): ReturnType<AppEditor['getTextCursorPosition']>['block'][] {
  if (blockId) {
    const b = editor.getBlock(blockId)
    if (b) return [b]
  }
  return editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block]
}

function hasSelectedText(): boolean {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && sel.toString().trim() !== ''
}

/** Mouse-down on a button must not take the selection away from the editor. */
const keep = (e: React.MouseEvent): void => e.preventDefault()

export function BlockMenu({ editor, x, y, onClose, blockId }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<'turn' | 'color' | null>(null)
  const [linking, setLinking] = useState(false)
  const [url, setUrl] = useState('')
  const [pos, setPos] = useState({ left: x, top: y })
  const textSelected = useRef(!blockId && hasSelectedText())
  const current = targetBlocks(editor, blockId)[0]
  // Near the right edge, sub-menus open to the left.
  const flip = pos.left + 230 + 230 > window.innerWidth

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(y + 6, window.innerHeight - el.offsetHeight - 8))
    })
  }, [x, y])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (linking) return
      if (e.key === 'Escape' || (!e.ctrlKey && !e.metaKey && e.key.length === 1)) onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, linking])

  const style = (name: 'bold' | 'italic' | 'underline' | 'strike' | 'code'): void => {
    editor.toggleStyles({ [name]: true } as never)
    editor.focus()
  }
  const active = editor.getActiveStyles() as Record<string, unknown>

  const turnInto = (to: Partial): void => {
    for (const b of targetBlocks(editor, blockId)) {
      // Keep the block's colours when changing its type.
      const keepProps = Object.fromEntries(
        Object.entries(b.props as Record<string, unknown>).filter(([k]) => k === 'textColor' || k === 'backgroundColor')
      )
      editor.updateBlock(b, { type: to.type, props: { ...keepProps, ...to.props } } as never)
    }
    editor.focus()
    onClose()
  }

  const textColor = (value: string): void => {
    if (textSelected.current) {
      if (value === 'default') editor.removeStyles({ textColor: '' } as never)
      else editor.addStyles({ textColor: value } as never)
    } else {
      for (const b of targetBlocks(editor, blockId)) editor.updateBlock(b, { props: { textColor: value } } as never)
    }
    editor.focus()
    onClose()
  }

  const background = (value: string): void => {
    for (const b of targetBlocks(editor, blockId)) editor.updateBlock(b, { props: { backgroundColor: value } } as never)
    editor.focus()
    onClose()
  }

  const props = (current?.props ?? {}) as Record<string, unknown>

  return (
    <div className="block-menu" ref={ref} style={pos} onMouseDown={(e) => e.stopPropagation()}>
      {textSelected.current && (
        <div className="block-menu-format">
          {(
            [
              ['bold', 'B', 'Bold (Ctrl+B)'],
              ['italic', 'I', 'Italic (Ctrl+I)'],
              ['underline', 'U', 'Underline (Ctrl+U)'],
              ['strike', 'S', 'Strikethrough'],
              ['code', '</>', 'Code']
            ] as const
          ).map(([name, label, title]) => (
            <button
              key={name}
              title={title}
              className={`format-${name}${active[name] ? ' on' : ''}`}
              onMouseDown={keep}
              onClick={() => style(name)}
            >
              {label}
            </button>
          ))}
          <button title="Link" className={linking ? 'on' : ''} onMouseDown={keep} onClick={() => setLinking((l) => !l)}>
            🔗
          </button>
        </div>
      )}
      {linking && (
        <form
          className="block-menu-link"
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) editor.createLink(/^[a-z]+:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`)
            onClose()
          }}
        >
          <input autoFocus placeholder="Paste a link, then Enter" value={url} onChange={(e) => setUrl(e.target.value)} />
        </form>
      )}

      <div className="block-menu-items">
        <button
          className={`block-menu-item${sub === 'turn' ? ' open' : ''}`}
          onMouseDown={keep}
          onMouseEnter={() => setSub('turn')}
          onClick={() => setSub('turn')}
        >
          <span className="block-menu-icon"><Repeat2 size={16} strokeWidth={1.6} /></span> Turn into <span className="block-menu-arrow"><ChevronRight size={14} /></span>
        </button>
        <button
          className={`block-menu-item${sub === 'color' ? ' open' : ''}`}
          onMouseDown={keep}
          onMouseEnter={() => setSub('color')}
          onClick={() => setSub('color')}
        >
          <span className="block-menu-icon"><Palette size={16} strokeWidth={1.6} /></span> Color <span className="block-menu-arrow"><ChevronRight size={14} /></span>
        </button>
        {blockId && (
          <>
            <button
              className="block-menu-item"
              onMouseDown={keep}
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                const b = editor.getBlock(blockId)
                if (b) editor.insertBlocks([b as never], b, 'after')
                onClose()
              }}
            >
              <span className="block-menu-icon"><Copy size={16} strokeWidth={1.6} /></span> Duplicate
            </button>
            <button
              className="block-menu-item danger"
              onMouseDown={keep}
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                editor.removeBlocks([blockId])
                onClose()
              }}
            >
              <span className="block-menu-icon"><Trash2 size={16} strokeWidth={1.6} /></span> Delete
            </button>
          </>
        )}
      </div>

      {sub === 'turn' && (
        <div className={`block-submenu${flip ? ' flip' : ''}`}>
          {TURN_INTO.map((t) => {
            const isCurrent =
              current?.type === t.to.type &&
              (t.to.type !== 'heading' ||
                (props.level === t.to.props?.level && !!props.isToggleable === !!t.to.props?.isToggleable))
            return (
              <button key={t.label} className={`block-menu-item${isCurrent ? ' current' : ''}`} onMouseDown={keep} onClick={() => turnInto(t.to)}>
                <span className="block-menu-icon turn-icon">{t.icon}</span> {t.label}
                {isCurrent && <span className="block-menu-check">✓</span>}
              </button>
            )
          })}
        </div>
      )}

      {sub === 'color' && (
        <div className={`block-submenu${flip ? ' flip' : ''}`}>
          <div className="block-menu-heading">{textSelected.current ? 'Text colour (selected text)' : 'Text colour'}</div>
          {COLORS.map(([value, name]) => (
            <button key={`t-${value}`} className="block-menu-item" onMouseDown={keep} onClick={() => textColor(value)}>
              <span className="swatch" data-text-color={value}>A</span> {name} text
            </button>
          ))}
          <div className="block-menu-heading">Block background</div>
          {COLORS.map(([value, name]) => (
            <button key={`b-${value}`} className="block-menu-item" onMouseDown={keep} onClick={() => background(value)}>
              <span className="swatch" data-background-color={value}>A</span> {value === 'default' ? 'No background' : `${name} background`}
              {props.backgroundColor === value && <span className="block-menu-check">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
