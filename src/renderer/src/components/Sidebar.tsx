// The left sidebar: workspace menu, quick find, pinned pages, the page tree and trash.

import { useEffect, useRef, useState } from 'react'
import type { PageSummary } from '@shared/types'
import { displayTitle, type ChildMap } from '../tree'
import { Menu, type MenuItem } from './Menu'
import { Archive, ArchiveRestore, Globe, Table2, X } from 'lucide-react'
import { AppLogo } from '../AppLogo'
import { ChevronRight, ChevronsLeft, Download, FileUp, FolderInput, FolderOpen, MoreHorizontal, PageIcon, Pencil, Plus, Search, Settings, SquarePen, Trash2, Pin, PinOff } from '../icons'

const LI = { size: 16, strokeWidth: 1.6 }

export interface SidebarActions {
  open: (id: string) => void
  create: (parentId: string | null) => void
  move: (id: string, parentId: string | null, beforeId: string | null) => void
  rename: (id: string, title: string) => void
  trash: (id: string) => void
  /** Several pages to the trash (the sidebar selection). */
  trashMany: (ids: string[]) => void
  /** Opens the "Move to…" picker for a page. */
  moveTo: (id: string) => void
  favorite: (id: string, favorite: boolean) => void
  quickFind: () => void
  openTrash: () => void
  openSettings: () => void
  importPages: (parentId: string | null, from?: 'files' | 'folder') => void
  createDatabase: (parentId: string | null) => void
  openDataFolder: () => void
  backupNow: () => void
  /** Null in a browser tab (needs the app's file dialogs). */
  exportWorkspace: (() => void) | null
  restoreWorkspace: (() => void) | null
  hide: () => void
  /** Opens Rubicon in a browser tab; null when already in one. */
  openInBrowser: (() => void) | null
}

interface Props {
  pages: PageSummary[]
  tree: ChildMap
  currentId: string | null
  expanded: Set<string>
  toggle: (id: string, open?: boolean) => void
  actions: SidebarActions
  version: string
  dev: boolean
}

type Zone = 'before' | 'inside' | 'after'

export function Sidebar(props: Props): React.JSX.Element {
  const { pages, tree, actions } = props
  const [menu, setMenu] = useState<{ x: number; y: number; items: (MenuItem | 'divider')[] } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; zone: Zone } | null>(null)
  const favorites = pages.filter((p) => p.favorite)
  // Ctrl-click picks pages one by one, Shift-click a range of the rows shown.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const visibleOrder = (): string[] => {
    const out: string[] = []
    const walk = (parent: string | null): void => {
      for (const p of tree.get(parent) ?? []) {
        out.push(p.id)
        if (props.expanded.has(p.id)) walk(p.id)
      }
    }
    walk(null)
    return out
  }
  const rowClick = (e: React.MouseEvent, id: string): void => {
    if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev)
        // Starting a selection includes the page that is open, as in Notion.
        if (next.size === 0 && props.currentId && props.currentId !== id) next.add(props.currentId)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      setAnchor(id)
      return
    }
    if (e.shiftKey) {
      const order = visibleOrder()
      const from = order.indexOf(anchor ?? props.currentId ?? id)
      const to = order.indexOf(id)
      if (from >= 0 && to >= 0) setSelected(new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1)))
      return
    }
    setSelected(new Set())
    setAnchor(id)
    actions.open(id)
  }
  const clearSelection = (): void => setSelected(new Set())
  const trashSelected = (): void => {
    const ids = [...selected].filter((id) => pages.some((p) => p.id === id))
    clearSelection()
    if (ids.length) actions.trashMany(ids)
  }
  // Delete / Backspace trashes the selection; Escape clears it.
  const latestTrash = useRef(trashSelected)
  latestTrash.current = trashSelected
  useEffect(() => {
    if (selected.size === 0) return
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (e.key === 'Escape') setSelected(new Set())
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        latestTrash.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  const pageMenu = (page: PageSummary, x: number, y: number): void => {
    if (selected.size > 1 && selected.has(page.id)) {
      setMenu({
        x,
        y,
        items: [
          { label: `Move ${selected.size} pages to trash`, icon: <Trash2 {...LI} />, danger: true, onClick: trashSelected },
          { label: 'Clear selection', icon: <X {...LI} />, onClick: clearSelection }
        ]
      })
      return
    }
    setMenu({
      x,
      y,
      items: [
        {
          label: page.favorite ? 'Unpin from the sidebar' : 'Pin to the sidebar',
          icon: page.favorite ? <PinOff {...LI} /> : <Pin {...LI} />,
          onClick: () => actions.favorite(page.id, !page.favorite)
        },
        { label: 'Rename', icon: <Pencil {...LI} />, onClick: () => setRenaming(page.id) },
        { label: 'Add a sub-page', icon: <Plus {...LI} />, onClick: () => actions.create(page.id) },
        { label: 'Add a database inside', icon: <Table2 {...LI} />, onClick: () => actions.createDatabase(page.id) },
        { label: 'Import pages into this one…', icon: <FileUp {...LI} />, onClick: () => actions.importPages(page.id) },
        { label: 'Import a folder into this one…', icon: <FolderInput {...LI} />, onClick: () => actions.importPages(page.id, 'folder') },
        { label: 'Move to…', icon: <FolderInput {...LI} />, onClick: () => actions.moveTo(page.id) },
        'divider',
        { label: 'Move to trash', icon: <Trash2 {...LI} />, danger: true, onClick: () => actions.trash(page.id) }
      ]
    })
  }

  const workspaceMenu = (x: number, y: number): void => {
    setMenu({
      x,
      y,
      items: [
        { label: 'Settings', icon: <Settings {...LI} />, hint: 'Ctrl+,', onClick: actions.openSettings },
        'divider',
        ...(actions.openInBrowser
          ? [{ label: 'Open in browser', icon: <Globe {...LI} />, onClick: actions.openInBrowser } satisfies MenuItem]
          : []),
        { label: 'Back up now', icon: <Download {...LI} />, onClick: actions.backupNow },
        ...(actions.exportWorkspace && actions.restoreWorkspace
          ? ([
              { label: 'Export the whole workspace…', icon: <Archive {...LI} />, onClick: actions.exportWorkspace },
              { label: 'Restore from an export…', icon: <ArchiveRestore {...LI} />, onClick: actions.restoreWorkspace }
            ] satisfies MenuItem[])
          : []),
        { label: 'Open data folder', icon: <FolderOpen {...LI} />, onClick: actions.openDataFolder },
        'divider',
        { label: 'Hide sidebar', icon: <ChevronsLeft {...LI} />, hint: 'Ctrl+\\', onClick: actions.hide }
      ]
    })
  }

  const handleDrop = (target: PageSummary, zone: Zone): void => {
    if (!dragId || dragId === target.id) return
    if (zone === 'inside') {
      actions.move(dragId, target.id, null)
      props.toggle(target.id, true)
      return
    }
    const siblings = (tree.get(target.parentId) ?? []).filter((p) => p.id !== dragId)
    const index = siblings.findIndex((p) => p.id === target.id)
    const before = zone === 'before' ? target.id : (siblings[index + 1]?.id ?? null)
    actions.move(dragId, target.parentId, before)
  }

  const renderItem = (page: PageSummary, depth: number, inFavorites: boolean): React.JSX.Element => {
    const kids = inFavorites ? [] : (tree.get(page.id) ?? [])
    const open = !inFavorites && props.expanded.has(page.id)
    const dropHere = !inFavorites && drop?.id === page.id ? drop.zone : null
    return (
      <div key={`${inFavorites ? 'f' : 'p'}-${page.id}`}>
        <div
          className={[
            'tree-row',
            props.currentId === page.id ? 'active' : '',
            !inFavorites && selected.has(page.id) ? 'selected' : '',
            dropHere ? `drop-${dropHere}` : '',
            dragId === page.id ? 'dragging' : ''
          ].join(' ')}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable={!inFavorites && renaming !== page.id}
          onDragStart={(e) => {
            setDragId(page.id)
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', page.id)
          }}
          onDragEnd={() => {
            setDragId(null)
            setDrop(null)
          }}
          onDragOver={(e) => {
            if (inFavorites || !dragId || dragId === page.id) return
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect()
            const y = (e.clientY - r.top) / r.height
            setDrop({ id: page.id, zone: y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside' })
          }}
          onDragLeave={() => setDrop((d) => (d?.id === page.id ? null : d))}
          onDrop={(e) => {
            e.preventDefault()
            if (drop?.id === page.id) handleDrop(page, drop.zone)
            setDrop(null)
            setDragId(null)
          }}
          onClick={(e) => (inFavorites ? actions.open(page.id) : rowClick(e, page.id))}
          onContextMenu={(e) => {
            e.preventDefault()
            pageMenu(page, e.clientX, e.clientY)
          }}
        >
          <button
            className="tree-toggle"
            onClick={(e) => {
              e.stopPropagation()
              if (!inFavorites) props.toggle(page.id)
            }}
            aria-label={open ? 'Collapse' : 'Expand'}
          >
            <span className="tree-icon"><PageIcon icon={page.icon} /></span>
            {!inFavorites && <span className={`tree-chevron${open ? ' open' : ''}`}><ChevronRight size={14} strokeWidth={2} /></span>}
          </button>
          {renaming === page.id ? (
            <input
              className="tree-rename"
              autoFocus
              defaultValue={page.title}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                actions.rename(page.id, e.currentTarget.value)
                setRenaming(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') setRenaming(null)
              }}
            />
          ) : (
            <span className={`tree-title${page.title.trim() ? '' : ' untitled'}`}>
              {displayTitle(page.title)}
            </span>
          )}
          <span className="tree-actions">
            <button
              title="Delete, rename and more"
              onClick={(e) => {
                e.stopPropagation()
                const r = e.currentTarget.getBoundingClientRect()
                pageMenu(page, r.left, r.bottom + 4)
              }}
            >
              <MoreHorizontal {...LI} />
            </button>
            {!inFavorites && (
              <button
                title="Add a page inside"
                onClick={(e) => {
                  e.stopPropagation()
                  actions.create(page.id)
                }}
              >
                <Plus {...LI} />
              </button>
            )}
          </span>
        </div>
        {open && (
          <div>
            {kids.length === 0 ? (
              <div className="tree-empty" style={{ paddingLeft: 8 + (depth + 1) * 14 + 22 }}>
                No pages inside
              </div>
            ) : (
              kids.map((k) => renderItem(k, depth + 1, false))
            )}
          </div>
        )}
      </div>
    )
  }

  const topLevel = tree.get(null) ?? []

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <button
          className="workspace-switcher"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            workspaceMenu(r.left + 8, r.bottom + 4)
          }}
        >
          <span className="workspace-logo">
            <AppLogo />
          </span>
          <span className="workspace-name">Rubicon</span>
          {props.dev && <span className="dev-badge">dev</span>}
        </button>
        <button className="sidebar-hide" title="Hide sidebar (Ctrl+\)" aria-label="Hide sidebar" onClick={actions.hide}>
          <ChevronsLeft {...LI} />
        </button>
      </div>

      <button className="sidebar-action" onClick={actions.quickFind}>
        <span className="sidebar-action-icon"><Search {...LI} /></span> Search
        <span className="sidebar-hint">Ctrl+P</span>
      </button>
      <button className="sidebar-action" onClick={() => actions.create(null)}>
        <span className="sidebar-action-icon"><SquarePen {...LI} /></span> New page
        <span className="sidebar-hint">Ctrl+N</span>
      </button>
      <button
        className="sidebar-action"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setMenu({
            x: r.left + 12,
            y: r.bottom + 2,
            items: [
              { label: 'Files…  (Markdown, HTML, CSV, PDF, zip)', icon: <FileUp {...LI} />, onClick: () => actions.importPages(null) },
              { label: 'A folder…  (an unzipped Notion export)', icon: <FolderInput {...LI} />, onClick: () => actions.importPages(null, 'folder') }
            ]
          })
        }}
      >
        <span className="sidebar-action-icon"><FileUp {...LI} /></span> Import
        <span className="sidebar-hint">MD · HTML · CSV · PDF · ZIP</span>
      </button>

      {selected.size > 0 && (
        <div className="sidebar-selection">
          <span className="count">{selected.size} selected</span>
          <button className="danger" onClick={trashSelected} title="Move the selected pages to the trash (Delete)">
            Move to trash
          </button>
          <button onClick={clearSelection} title="Clear the selection (Esc)">
            Clear
          </button>
        </div>
      )}
      <div className="sidebar-scroll">
        {favorites.length > 0 && (
          <section>
            <div className="sidebar-section">Pinned</div>
            {favorites.map((p) => renderItem(p, 0, true))}
          </section>
        )}
        <section
          onDragOver={(e) => {
            // Dropping on empty space below the tree moves the page to the end of the top level.
            if (dragId && e.target === e.currentTarget) e.preventDefault()
          }}
          onDrop={(e) => {
            if (dragId && e.target === e.currentTarget) {
              e.preventDefault()
              actions.move(dragId, null, null)
              setDragId(null)
              setDrop(null)
            }
          }}
          className="sidebar-pages"
        >
          <div className="sidebar-section">
            Pages
            <button className="section-add" title="New database" onClick={() => actions.createDatabase(null)}>
              <Table2 {...LI} />
            </button>
            <button className="section-add" title="New page" onClick={() => actions.create(null)}>
              <Plus {...LI} />
            </button>
          </div>
          {topLevel.map((p) => renderItem(p, 0, false))}
          {topLevel.length === 0 && <div className="tree-empty">No pages yet</div>}
        </section>
      </div>

      <div className="sidebar-footer">
        <button className="sidebar-action" onClick={actions.openTrash}>
          <span className="sidebar-action-icon"><Trash2 {...LI} /></span> Trash
        </button>
        <button className="sidebar-action settings-button" title="Settings (Ctrl+,)" onClick={actions.openSettings}>
          <Settings {...LI} />
        </button>
        <div className="version">v{props.version}</div>
      </div>

      {menu && <Menu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}
