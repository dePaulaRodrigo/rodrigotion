// The open page: breadcrumb bar, icon, title and (for now) the list of sub-pages.
// The block editor replaces the placeholder body in phase 2.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ClaudeAccess, Page, PageSummary } from '@shared/types'
import { displayTitle } from '../tree'
import { IconPicker } from './IconPicker'
import { Menu, type MenuItem } from './Menu'
import { Editor, type EditorHandle } from './Editor'
import { DatabaseView } from '../database/DatabaseView'
import { RowProperties } from '../database/RowProperties'
import { api } from '../api'
import { bridge } from '../bridge'
import { Check, ChevronsRight, Eye, FileDown, FolderInput, FileUp, History, MoreHorizontal, PageIcon, Plus, Pencil, Presentation, Sparkles, Star, Trash2, ZoomIn, ZoomOut } from '../icons'

const LI = { size: 16, strokeWidth: 1.6 }

interface Props {
  page: Page
  trail: PageSummary[]
  subPages: PageSummary[]
  sidebarHidden: boolean
  onShowSidebar: () => void
  onOpen: (id: string) => void
  onTitle: (id: string, title: string) => void
  onIcon: (id: string, icon: string | null) => void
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
  const editorRef = useRef<EditorHandle>(null)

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
        <nav className="breadcrumbs">
          {props.trail.map((p, i) => (
            <span key={p.id} className="crumb-wrap">
              {i > 0 && <span className="crumb-sep">/</span>}
              <button className="crumb" onClick={() => props.onOpen(p.id)}>
                {p.icon && <span className="crumb-icon">{p.icon}</span>}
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
            title={props.favorite ? 'Remove from favourites' : 'Add to favourites'}
            onClick={() => props.onFavorite(page.id, !props.favorite)}
          >
            <Star {...LI} fill={props.favorite ? 'currentColor' : 'none'} />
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

      <div className="page-scroll">
        <div className={`page${page.kind === 'database' ? ' page-wide' : ''}`}>
          <div className="page-header">
            {page.icon ? (
              <button
                className="page-icon"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  setPicker({ x: r.left, y: r.bottom + 6 })
                }}
              >
                {page.icon}
              </button>
            ) : (
              <div className="page-header-controls">
                <button
                  className="ghost-button"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setPicker({ x: r.left, y: r.bottom + 6 })
                  }}
                >
                  ☺ Add icon
                </button>
              </div>
            )}
            <textarea
              ref={titleRef}
              className="page-title"
              rows={1}
              placeholder="Untitled"
              readOnly={props.presenting}
              value={title}
              spellCheck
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
              editable={!props.presenting}
              onError={props.onError}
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
            <button className="ghost-button add-subpage" onClick={() => props.onCreate(page.id)}>
              + Add a page inside
            </button>
          </div>)}
        </div>
      </div>

      {picker && (
        <IconPicker
          x={picker.x}
          y={picker.y}
          onPick={(icon) => props.onIcon(page.id, icon)}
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
