// The open page: breadcrumb bar, icon, title and (for now) the list of sub-pages.
// The block editor replaces the placeholder body in phase 2.

import { PageOutline, type OutlineHeading } from './PageOutline'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ClaudeAccess, Page, PageSummary } from '@shared/types'
import { displayTitle } from '../tree'
import { IconPicker } from './IconPicker'
import { choosePicture } from '../pictures'
import { isImageIcon } from '@shared/icon'
import { Image as ImageIcon } from 'lucide-react'
import { Menu, type MenuItem } from './Menu'
import { Editor, type EditorHandle } from './Editor'
import { DatabaseView } from '../database/DatabaseView'
import { RowProperties } from '../database/RowProperties'
import { api, errorMessage } from '../api'
import { bridge } from '../bridge'
import { Check, ChevronLeft, ChevronRight, ChevronsRight, Eye, FileDown, FolderInput, FileUp, History, MoreHorizontal, PageIcon, Plus, Pencil, Presentation, Sparkles, Trash2, ZoomIn, ZoomOut, Pin } from '../icons'

const LI = { size: 16, strokeWidth: 1.6 }

interface Props {
  page: Page
  trail: PageSummary[]
  subPages: PageSummary[]
  sidebarHidden: boolean
  onShowSidebar: () => void
  /** Back / forward through the pages visited, as in a browser. */
  canBack: boolean
  canForward: boolean
  onNav: (dir: 'back' | 'forward') => void
  onOpen: (id: string) => void
  onTitle: (id: string, title: string) => void
  onIcon: (id: string, icon: string | null) => void
  /** Cover picture and where it sits. */
  onCover: (id: string, patch: { cover?: string | null; coverY?: number }) => void
  onCreate: (parentId: string | null) => void
  onFavorite: (id: string, favorite: boolean) => void
  onTrash: (id: string) => void
  onHistory: (id: string) => void
  onExportPdf: (variant: 'teacher' | 'student', flush: () => void) => void
  presenting: boolean
  onPresent: () => void
  onImport: (parentId: string) => void
  onClaudeAccess: (id: string, access: ClaudeAccess) => void
  onMoveTo: (id: string) => void
  zoom: number
  onZoom: (step: 'in' | 'out' | 'reset') => void
  favorite: boolean
  theme: 'light' | 'dark'
  toolbarOn: 'rightclick' | 'shortcut' | 'selection'
  onError: (message: string) => void
}

export function PageView(props: Props): React.JSX.Element {
  const { page } = props
  const [title, setTitle] = useState(page.title)
  const [picker, setPicker] = useState<{ x: number; y: number } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: (MenuItem | 'divider')[] } | null>(null)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  // Repositioning the cover: where it sits while being dragged (0–100).
  const [coverDrag, setCoverDrag] = useState<number | null>(null)
  const coverRef = useRef<HTMLDivElement>(null)
  const coverImg = useRef<HTMLImageElement>(null)
  const dragFrom = useRef<{ y: number; start: number } | null>(null)
  useEffect(() => setCoverDrag(null), [page.id])

  const uploadIcon = (): void => {
    choosePicture(page.id).then(
      (url) => url && props.onIcon(page.id, url),
      (e) => props.onError(errorMessage(e))
    )
  }
  const uploadCover = (): void => {
    choosePicture(page.id).then(
      (url) => url && props.onCover(page.id, { cover: url, coverY: 50 }),
      (e) => props.onError(errorMessage(e))
    )
  }
  /** How far (in screen pixels) the cover picture reaches beyond its frame. */
  const coverOverflow = (): number => {
    const img = coverImg.current
    const frame = coverRef.current
    if (!img || !frame || !img.naturalWidth) return 0
    return Math.max(0, (frame.clientWidth * img.naturalHeight) / img.naturalWidth - frame.clientHeight)
  }
  const editorRef = useRef<EditorHandle>(null)
  const [words, setWords] = useState<{ total: number; selected: number } | null>(null)
  const [headings, setHeadings] = useState<OutlineHeading[]>([])
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // (Each page's editor reports its own headings when it opens.)

  // A different page was opened: show its title. A new, empty page gets the cursor.
  useEffect(() => {
    if (page.title === '') titleRef.current?.focus()
  }, [page.id])

  // Claude saves what is being typed here before it changes this page.
  useEffect(() => {
    bridge.flushEditor = async (ids) => {
      if (ids.includes(page.id)) await editorRef.current?.flush()
    }
    return () => {
      bridge.flushEditor = async () => {}
    }
  }, [page.id])

  // What Claude may do here, after inheritance (shown in the top bar and the ⋯ menu).
  const [claude, setClaude] = useState<{ access: 'read' | 'write'; decidedBy: string | null } | null>(null)
  useEffect(() => {
    api.claudeAccessOf(page.id).then(setClaude, () => setClaude(null))
  }, [page.id, page.claudeAccess])
  const decidedByTitle = claude?.decidedBy && claude.decidedBy !== page.id ? displayTitle(props.trail.find((p) => p.id === claude.decidedBy)?.title ?? '') : null
  const inherited = claude ? (claude.access === 'write' ? 'can edit' : 'read only') + (decidedByTitle ? `, from "${decidedByTitle}"` : ', the default') : '…'

  // Renamed from the sidebar while open.
  useEffect(() => setTitle(page.title), [page.title])

  // The title box grows with long titles.
  useLayoutEffect(() => {
    const el = titleRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [title])

  return (
    <main className="page-area" data-page-id={page.id}>
      {props.presenting && (
        <button className="present-exit" onClick={props.onPresent} title="Leave presentation (F5)">
          ✕ F5
        </button>
      )}
      <div className="topbar">
        {props.sidebarHidden && (
          <button className="topbar-button" title="Show sidebar (Ctrl+\)" onClick={props.onShowSidebar}>
            <ChevronsRight {...LI} />
          </button>
        )}
        <div className="nav-buttons">
          <button className="topbar-button" title="Back (Alt+←)" aria-label="Back" disabled={!props.canBack} onClick={() => props.onNav('back')}>
            <ChevronLeft {...LI} />
          </button>
          <button className="topbar-button" title="Forward (Alt+→)" aria-label="Forward" disabled={!props.canForward} onClick={() => props.onNav('forward')}>
            <ChevronRight {...LI} />
          </button>
        </div>
        <nav className="breadcrumbs">
          {props.trail.map((p, i) => (
            <span key={p.id} className="crumb-wrap">
              {i > 0 && <span className="crumb-sep">/</span>}
              <button className="crumb" onClick={() => props.onOpen(p.id)}>
                {p.icon && <span className="crumb-icon"><PageIcon icon={p.icon} size={16} /></span>}
                {p.id === page.id ? displayTitle(title) : displayTitle(p.title)}
              </button>
            </span>
          ))}
        </nav>
        <div className="topbar-right">
          {Math.abs(props.zoom - 1) > 0.001 && (
            <button className="zoom-pill" title="Back to 100% (Ctrl 0)" onClick={() => props.onZoom('reset')}>
              {Math.round(props.zoom * 100)}%
            </button>
          )}
          {claude && !props.presenting && (
            <span
              className={`claude-pill ${claude.access}`}
              title={claude.access === 'write' ? 'Claude can edit this page (⋯ menu to change)' : 'Claude can read this page but not change it (⋯ menu to change)'}
            >
              <Sparkles size={13} strokeWidth={1.8} />
              {claude.access === 'write' ? 'Claude can edit' : 'Claude: read only'}
            </span>
          )}
          <button
            className="topbar-button"
            title={props.favorite ? 'Unpin from the sidebar' : 'Pin to the sidebar'}
            onClick={() => props.onFavorite(page.id, !props.favorite)}
          >
            <Pin {...LI} fill={props.favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            className="topbar-button"
            title="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({
                x: r.right - 220,
                y: r.bottom + 4,
                items: [
                  { label: 'Add a sub-page', icon: <Plus {...LI} />, onClick: () => props.onCreate(page.id) },
                  { label: 'Import pages into this one…', icon: <FileUp {...LI} />, onClick: () => props.onImport(page.id) },
                  { label: 'Move to…', icon: <FolderInput {...LI} />, onClick: () => props.onMoveTo(page.id) },
                  {
                    label: 'Page history',
                    icon: <History {...LI} />,
                    onClick: () => {
                      editorRef.current?.flush()
                      props.onHistory(page.id)
                    }
                  },
                  'divider',
                  {
                    label: 'Export PDF for students',
                    icon: <FileDown {...LI} />,
                    onClick: () => props.onExportPdf('student', () => editorRef.current?.flush())
                  },
                  {
                    label: 'Export PDF with teacher notes',
                    icon: <FileDown {...LI} />,
                    onClick: () => props.onExportPdf('teacher', () => editorRef.current?.flush())
                  },
                  { label: 'Present', icon: <Presentation {...LI} />, hint: 'F5', onClick: props.onPresent },
                  'divider',
                  { label: 'Zoom in', icon: <ZoomIn {...LI} />, hint: 'Ctrl +', onClick: () => props.onZoom('in') },
                  { label: 'Zoom out', icon: <ZoomOut {...LI} />, hint: 'Ctrl −', onClick: () => props.onZoom('out') },
                  ...(props.zoom !== 1 ? [{ label: 'Actual size (100%)', icon: <Check {...LI} />, hint: 'Ctrl 0', onClick: () => props.onZoom('reset') }] : []),
                  'divider',
                  {
                    label: 'Claude can edit',
                    icon: page.claudeAccess === 'write' ? <Check {...LI} /> : <Pencil {...LI} />,
                    onClick: () => props.onClaudeAccess(page.id, 'write')
                  },
                  {
                    label: 'Claude can only read',
                    icon: page.claudeAccess === 'read' ? <Check {...LI} /> : <Eye {...LI} />,
                    onClick: () => props.onClaudeAccess(page.id, 'read')
                  },
                  {
                    label: `Claude: same as above (${page.claudeAccess === 'inherit' ? inherited : 'page above'})`,
                    icon: page.claudeAccess === 'inherit' ? <Check {...LI} /> : <Sparkles {...LI} />,
                    onClick: () => props.onClaudeAccess(page.id, 'inherit')
                  },
                  'divider',
                  { label: 'Move to trash', icon: <Trash2 {...LI} />, danger: true, onClick: () => props.onTrash(page.id) }
                ]
              })
            }}
          >
            <MoreHorizontal {...LI} />
          </button>
        </div>
      </div>

      <div className="page-scroll" ref={setScroller}>
        {page.cover && (
          <div
            ref={coverRef}
            className={`page-cover${coverDrag !== null ? ' repositioning' : ''}`}
            onPointerDown={(e) => {
              if (coverDrag === null || e.button !== 0 || (e.target as HTMLElement).closest('button')) return
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              dragFrom.current = { y: e.clientY, start: coverDrag }
            }}
            onPointerMove={(e) => {
              const d = dragFrom.current
              if (!d) return
              const overflow = coverOverflow()
              if (overflow <= 0) return
              // Dragging the picture down shows more of its top.
              setCoverDrag(Math.min(100, Math.max(0, d.start - ((e.clientY - d.y) / overflow) * 100)))
            }}
            onPointerUp={() => {
              dragFrom.current = null
            }}
          >
            <img ref={coverImg} src={page.cover} alt="" draggable={false} style={{ objectPosition: `center ${coverDrag ?? page.coverY}%` }} />
            {coverDrag !== null && <div className="cover-hint">Drag the picture up or down</div>}
            <div className="cover-controls">
              {coverDrag !== null ? (
                <>
                  <button
                    onClick={() => {
                      props.onCover(page.id, { coverY: Math.round(coverDrag * 10) / 10 })
                      setCoverDrag(null)
                    }}
                  >
                    Save position
                  </button>
                  <button onClick={() => setCoverDrag(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button onClick={uploadCover}>Change cover</button>
                  <button onClick={() => setCoverDrag(page.coverY)}>Reposition</button>
                  <button onClick={() => props.onCover(page.id, { cover: null })}>Remove</button>
                </>
              )}
            </div>
          </div>
        )}
        <div className={`page${page.kind === 'database' ? ' page-wide' : ''}${page.cover ? ' has-cover' : ''}`}>
          <div className="page-header">
            {page.icon && (
              <button
                className={`page-icon${isImageIcon(page.icon) ? ' picture' : ''}`}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setPicker({ x: r.left, y: r.bottom + 6 })
                }}
              >
                <PageIcon icon={page.icon} size={78} />
              </button>
            )}
            {(!page.icon || !page.cover) && (
              <div className="page-header-controls">
                {!page.icon && (
                  <button
                    className="ghost-button"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      setPicker({ x: r.left, y: r.bottom + 6 })
                    }}
                  >
                    ☺ Add icon
                  </button>
                )}
                {!page.cover && (
                  <button className="ghost-button" onClick={uploadCover}>
                    <ImageIcon size={14} strokeWidth={1.75} /> Add cover
                  </button>
                )}
              </div>
            )}
            <textarea
              ref={titleRef}
              className="page-title"
              rows={1}
              placeholder="Untitled"
              value={title}
              spellCheck={false}
              onChange={(e) => {
                const value = e.target.value.replace(/[\r\n]+/g, ' ')
                setTitle(value)
                props.onTitle(page.id, value)
              }}
              onKeyDown={(e) => {
                // Enter or arrow down moves into the page body, as in Notion.
                if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === title.length)) {
                  e.preventDefault()
                  editorRef.current?.focusStart()
                }
              }}
            />
          </div>

          {page.isTemplate && <div className="template-banner">Template — new pages made from it start as a copy of this page.</div>}
          {page.databaseId && <RowProperties pageId={page.id} onError={props.onError} />}
          {page.kind === 'database' ? (
            <FullPageDatabase pageId={page.id} onError={props.onError} />
          ) : (
            <Editor
              ref={editorRef}
              pageId={page.id}
              initialContent={page.content}
              theme={props.theme}
              toolbarOn={props.toolbarOn}
              editable
              onError={props.onError}
              onWordCount={(total, selected) => setWords({ total, selected })}
              onOutline={setHeadings}
            />
          )}

          {page.kind !== 'database' && !page.databaseId && (<div className="subpages">
            {props.subPages.length > 0 && <div className="subpages-label">Pages inside</div>}
            {props.subPages.map((p) => (
              <button key={p.id} className="subpage-link" onClick={() => props.onOpen(p.id)}>
                <span className="subpage-icon"><PageIcon icon={p.icon} /></span>
                <span className={p.title.trim() ? 'subpage-title' : 'subpage-title untitled'}>
                  {displayTitle(p.title)}
                </span>
              </button>
            ))}
          </div>)}
        </div>
      </div>

      {!props.presenting && page.kind !== 'database' && <PageOutline headings={headings} scroller={scroller} />}

      {words && page.kind !== 'database' && (
        <div className="word-count" title="Words on this page (not counting the title or databases)">
          {words.selected > 0 ? `${words.selected.toLocaleString('en')} of ${words.total.toLocaleString('en')} words` : `${words.total.toLocaleString('en')} ${words.total === 1 ? 'word' : 'words'}`}
        </div>
      )}

      {picker && (
        <IconPicker
          x={picker.x}
          y={picker.y}
          onPick={(icon) => props.onIcon(page.id, icon)}
          onUpload={uploadIcon}
          onClose={() => setPicker(null)}
        />
      )}
      {menu && <Menu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </main>
  )
}

function FullPageDatabase({ pageId, onError }: { pageId: string; onError: (m: string) => void }): React.JSX.Element | null {
  const [databaseId, setDatabaseId] = useState<string | null>(null)
  useEffect(() => {
    api.databaseForPage(pageId).then((d) => setDatabaseId(d?.id ?? null), () => undefined)
  }, [pageId])
  if (!databaseId) return null
  return <DatabaseView databaseId={databaseId} inline={false} onError={onError} onExportPdfs={(ids, v) => bridge.exportPdfs(ids, v)} />
}
