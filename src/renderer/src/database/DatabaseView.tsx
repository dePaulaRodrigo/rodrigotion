// A database on screen: view tabs, the toolbar (filter, sort, properties,
// new row and templates), and the rows as a table or a gallery.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { DatabaseQuery, DatabaseRow, DatabaseViewDef, PropertyDef, ViewFilter } from '@shared/types'
import { api, errorMessage } from '../api'
import { bridge, useDataVersion } from '../bridge'
import { displayTitle } from '../tree'
import { FileDown, MoreHorizontal, PageIcon, Plus } from '../icons'
import { Menu } from '../components/Menu'
import { ArrowUpDown, ChevronDown, ChevronRight, Filter, LayoutGrid, Settings2, Table2 } from 'lucide-react'
import { Cell, valueOf } from './Cell'
import { opsFor, Tag, TypeIcon } from './model'
import { Popover } from './Popover'
import { AddPropertyMenu, PropertyMenu } from './PropertyMenu'

interface Props {
  databaseId: string
  /** true inside a page (block), false for a full-page database */
  inline: boolean
  onError: (m: string) => void
  onExportPdfs?: (rowIds: string[], variant: 'student' | 'teacher') => void
  /**
   * Inline only: shown folded (just its title and row count) when true;
   * `onToggle` folds or unfolds it. Left out = always shown.
   */
  collapsed?: boolean
  onToggle?: () => void
}

const LI = { size: 15, strokeWidth: 1.7 }
const MIN_WIDTH = 80
const DEFAULT_WIDTH = 180

export function DatabaseView({ databaseId, inline, onError, onExportPdfs, collapsed, onToggle }: Props): React.JSX.Element {
  const [data, setData] = useState<DatabaseQuery | null>(null)
  const [viewId, setViewId] = useState<string | null>(null)
  const [pop, setPop] = useState<{ kind: string; rect: DOMRect; prop?: PropertyDef; viewId?: string } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // ⋯ menu (Turn into page / inline); kept up here with the other state, before any early return.
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null)
  const version = useDataVersion()

  const load = useCallback(async () => {
    try {
      setData(await api.queryDatabase(databaseId, viewId))
    } catch (e) {
      onError(errorMessage(e))
    }
  }, [databaseId, viewId, onError])

  useEffect(() => {
    void load()
  }, [load, version])

  const changed = useCallback(() => {
    void load()
    bridge.dataChanged()
  }, [load])

  if (!data) return <div className="db db-loading">Loading database…</div>
  const { database, view, rows, templates } = data

  const saveView = async (next: DatabaseViewDef): Promise<void> => {
    // Show the change at once; save in the background.
    setData({ ...data, view: next, database: { ...database, views: database.views.map((v) => (v.id === next.id ? next : v)) } })
    try {
      await api.updateDatabase(database.id, { views: database.views.map((v) => (v.id === next.id ? next : v)) })
      void load()
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const visible = view.visible
    .map((id) => database.properties.find((p) => p.id === id))
    .filter((p): p is PropertyDef => !!p)
  // The title column always shows, first.
  const columns = [database.properties.find((p) => p.id === 'title')!, ...visible.filter((p) => p.id !== 'title')]

  const newRow = async (templateId?: string | null): Promise<void> => {
    try {
      const page = await api.createRow(database.id, { templateId: templateId === undefined ? undefined : templateId })
      changed()
      bridge.open(page.id)
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  // ⋯ → Turn into page / Turn into inline database.
  const turnInto = async (toInline: boolean): Promise<void> => {
    try {
      const before = await api.getPage(database.pageId)
      // Save what's being typed in the page that will change, first.
      await bridge.flushEditor([database.pageId, ...(before?.parentId ? [before.parentId] : [])])
      const d = await api.setDatabaseInline(database.id, toInline)
      bridge.dataChanged()
      if (toInline) {
        // Its own page is gone: show the page it now sits in (reloaded, so the new block shows).
        const host = before?.parentId ?? d.pageId
        bridge.reloadPage(host)
        bridge.error(`"${displayTitle(d.title)}" is now inline in its page`)
      } else {
        bridge.error(`"${displayTitle(d.title)}" is now a page inside this one; it still shows here`)
      }
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const open = (e: React.MouseEvent, kind: string, extra: Partial<NonNullable<typeof pop>> = {}): void =>
    setPop({ kind, rect: (e.currentTarget as HTMLElement).getBoundingClientRect(), ...extra })

  // A folded inline database: its title and how many rows, nothing else.
  const fold = inline && onToggle && (
    <button
      className={`db-fold${collapsed ? '' : ' open'}`}
      title={collapsed ? 'Show this database' : 'Fold this database away'}
      aria-label={collapsed ? 'Show this database' : 'Fold this database away'}
      aria-expanded={!collapsed}
      onClick={onToggle}
    >
      <ChevronRight size={18} strokeWidth={2} />
    </button>
  )
  if (inline && collapsed && onToggle) {
    return (
      <div className="db db-inline db-folded" contentEditable={false} onKeyDown={(e) => e.stopPropagation()}>
        <div className="db-inline-head">
          {fold}
          <button className="db-folded-title" onClick={onToggle}>
            {displayTitle(database.title) || 'Untitled database'}
            <span className="db-folded-count">
              {rows.length} {rows.length === 1 ? 'row' : 'rows'}
            </span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`db ${inline ? 'db-inline' : 'db-full'}`} contentEditable={false} onKeyDown={(e) => e.stopPropagation()}>
      {inline && (
        <div className="db-inline-head">
          {fold}
          <InlineTitle databaseId={database.id} title={database.title} onSaved={changed} onError={onError} />
        </div>
      )}

      <div className="db-bar">
        <div className="db-tabs">
          {database.views.map((v) => (
            <button
              key={v.id}
              className={`db-tab${v.id === view.id ? ' active' : ''}`}
              onClick={() => setViewId(v.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                open(e, 'view', { viewId: v.id })
              }}
              onDoubleClick={(e) => open(e, 'view', { viewId: v.id })}
            >
              {v.type === 'table' ? <Table2 {...LI} /> : <LayoutGrid {...LI} />} {v.name}
            </button>
          ))}
          <button className="db-tab db-tab-add" title="Add a view" onClick={(e) => open(e, 'addView')}>
            <Plus {...LI} />
          </button>
        </div>
        <div className="db-tools">
          {selected.size > 0 && onExportPdfs && (
            <button className="db-tool" onClick={(e) => open(e, 'export')}>
              <FileDown {...LI} /> Export {selected.size} PDF{selected.size > 1 ? 's' : ''}
            </button>
          )}
          <button className={`db-tool${view.filters.length ? ' on' : ''}`} onClick={(e) => open(e, 'filter')} title="Filter">
            <Filter {...LI} />
            {view.filters.length > 0 && view.filters.length}
          </button>
          <button className={`db-tool${view.sorts.length ? ' on' : ''}`} onClick={(e) => open(e, 'sort')} title="Sort">
            <ArrowUpDown {...LI} />
            {view.sorts.length > 0 && view.sorts.length}
          </button>
          <button className="db-tool" onClick={(e) => open(e, 'props')} title="Properties">
            <Settings2 {...LI} />
          </button>
          <button
            className="db-tool"
            title="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMoreMenu({ x: r.right - 230, y: r.bottom + 4 })
            }}
          >
            <MoreHorizontal {...LI} />
          </button>
          {moreMenu && (
            <Menu
              x={moreMenu.x}
              y={moreMenu.y}
              onClose={() => setMoreMenu(null)}
              items={[
                database.inline
                  ? { label: 'Turn into page', icon: <PageIcon icon={null} />, onClick: () => void turnInto(false) }
                  : { label: 'Turn into inline database', icon: <Table2 {...LI} />, onClick: () => void turnInto(true) }
              ]}
            />
          )}
          <div className="db-new">
            <button className="db-new-main" onClick={() => void newRow()}>
              New
            </button>
            <button className="db-new-more" title="Templates" onClick={(e) => open(e, 'templates')}>
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
      </div>

      {view.type === 'table' ? (
        <Table
          columns={columns}
          rows={rows}
          view={view}
          database={data.database}
          selected={selected}
          setSelected={setSelected}
          onChanged={changed}
          onError={onError}
          onHeader={(e, prop) => open(e, 'prop', { prop })}
          onAddProperty={(e) => open(e, 'addProp')}
          onNew={() => void newRow()}
          onResize={(propId, width) => void saveView({ ...view, widths: { ...view.widths, [propId]: width } })}
        />
      ) : (
        <Gallery columns={columns} rows={rows} view={view} database={data.database} onChanged={changed} onError={onError} onNew={() => void newRow()} />
      )}

      {/* ---- pop-ups ---- */}
      {pop?.kind === 'prop' && pop.prop && (
        <PropertyMenu
          anchor={pop.rect}
          database={database}
          prop={pop.prop}
          onClose={() => setPop(null)}
          onChanged={changed}
          onError={onError}
          onSort={(direction) => void saveView({ ...view, sorts: [{ propertyId: pop.prop!.id, direction }, ...view.sorts.filter((s) => s.propertyId !== pop.prop!.id)] })}
          onFilter={() => {
            const op = opsFor(pop.prop!.type)[0].op
            void saveView({ ...view, filters: [...view.filters, { propertyId: pop.prop!.id, op, value: null }] })
            setTimeout(() => setPop({ kind: 'filter', rect: pop.rect }), 0)
          }}
          onHide={() => void saveView({ ...view, visible: view.visible.filter((id) => id !== pop.prop!.id) })}
        />
      )}
      {pop?.kind === 'addProp' && <AddPropertyMenu anchor={pop.rect} database={database} onClose={() => setPop(null)} onAdded={changed} onError={onError} />}
      {pop?.kind === 'filter' && (
        <FilterPanel anchor={pop.rect} view={view} properties={database.properties} onChange={(filters) => void saveView({ ...view, filters })} onClose={() => setPop(null)} />
      )}
      {pop?.kind === 'sort' && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={320}>
          {view.sorts.length === 0 && <p className="menu-note">No sorts: rows show in the order they were added.</p>}
          {view.sorts.map((s, i) => (
            <div key={i} className="panel-line">
              <select value={s.propertyId} onChange={(e) => void saveView({ ...view, sorts: view.sorts.map((x, j) => (j === i ? { ...x, propertyId: e.target.value } : x)) })}>
                {database.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select value={s.direction} onChange={(e) => void saveView({ ...view, sorts: view.sorts.map((x, j) => (j === i ? { ...x, direction: e.target.value as 'asc' | 'desc' } : x)) })}>
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
              <button className="line-remove" onClick={() => void saveView({ ...view, sorts: view.sorts.filter((_, j) => j !== i) })}>
                ×
              </button>
            </div>
          ))}
          <button className="block-menu-item" onClick={() => void saveView({ ...view, sorts: [...view.sorts, { propertyId: 'title', direction: 'asc' }] })}>
            <Plus size={14} /> Add a sort
          </button>
        </Popover>
      )}
      {pop?.kind === 'props' && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={280}>
          <div className="block-menu-heading">Shown in this view (use the arrows to reorder)</div>
          {database.properties.map((p) => {
            const index = view.visible.indexOf(p.id)
            const on = p.id === 'title' || index !== -1
            const move = (dir: -1 | 1): void => {
              const list = [...view.visible]
              const j = index + dir
              if (index < 0 || j < 0 || j >= list.length) return
              ;[list[index], list[j]] = [list[j], list[index]]
              void saveView({ ...view, visible: list })
            }
            return (
              <div key={p.id} className="panel-line">
                <label className="prop-toggle">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={p.id === 'title'}
                    onChange={() => void saveView({ ...view, visible: on ? view.visible.filter((id) => id !== p.id) : [...view.visible, p.id] })}
                  />
                  <TypeIcon type={p.type} /> {p.name}
                </label>
                {on && p.id !== 'title' && (
                  <span className="prop-order">
                    <button onClick={() => move(-1)}>↑</button>
                    <button onClick={() => move(1)}>↓</button>
                  </span>
                )}
              </div>
            )
          })}
          {view.type === 'gallery' && (
            <label className="prop-toggle">
              <input type="checkbox" checked={view.cardPreview !== false} onChange={() => void saveView({ ...view, cardPreview: view.cardPreview === false })} />
              Show page covers on cards
            </label>
          )}
        </Popover>
      )}
      {pop?.kind === 'templates' && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={280}>
          <div className="block-menu-heading">New page from a template</div>
          {templates.length === 0 && <p className="menu-note">No templates yet.</p>}
          {templates.map((t) => (
            <div key={t.id} className="panel-line">
              <button className="block-menu-item" onClick={() => (setPop(null), void newRow(t.id))}>
                <PageIcon icon={t.icon} size={14} /> {displayTitle(t.title)}
                {database.defaultTemplateId === t.id && <span className="block-menu-check">default</span>}
              </button>
              <button className="line-remove" title="Edit template" onClick={() => (setPop(null), bridge.open(t.id))}>
                ✎
              </button>
              <button
                className="line-remove"
                title={database.defaultTemplateId === t.id ? 'Stop using as default' : 'Use for every new page'}
                onClick={() =>
                  void api
                    .updateDatabase(database.id, { defaultTemplateId: database.defaultTemplateId === t.id ? null : t.id })
                    .then(changed, (e) => onError(errorMessage(e)))
                }
              >
                ★
              </button>
            </div>
          ))}
          <button className="block-menu-item" onClick={() => (setPop(null), void newRow(null))}>
            Empty page
          </button>
          <div className="menu-divider" />
          <button
            className="block-menu-item"
            onClick={() =>
              void api.createTemplate(database.id).then(
                (t) => {
                  setPop(null)
                  changed()
                  bridge.open(t.id)
                },
                (e) => onError(errorMessage(e))
              )
            }
          >
            <Plus size={14} /> New template
          </button>
        </Popover>
      )}
      {pop?.kind === 'addView' && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={200}>
          {(['table', 'gallery'] as const).map((type) => (
            <button
              key={type}
              className="block-menu-item"
              onClick={() => {
                setPop(null)
                const v: DatabaseViewDef = {
                  id: Math.random().toString(36).slice(2, 10),
                  name: type === 'table' ? 'Table' : 'Gallery',
                  type,
                  filters: [],
                  sorts: [],
                  visible: [...view.visible],
                  widths: {},
                  cardPreview: type === 'gallery'
                }
                void api.updateDatabase(database.id, { views: [...database.views, v] }).then(() => setViewId(v.id), (e) => onError(errorMessage(e)))
              }}
            >
              {type === 'table' ? <Table2 {...LI} /> : <LayoutGrid {...LI} />} {type === 'table' ? 'Table' : 'Gallery'}
            </button>
          ))}
        </Popover>
      )}
      {pop?.kind === 'view' && pop.viewId && (
        <ViewMenu
          anchor={pop.rect}
          view={database.views.find((v) => v.id === pop.viewId)!}
          canDelete={database.views.length > 1}
          onClose={() => setPop(null)}
          onSave={(v) => void api.updateDatabase(database.id, { views: database.views.map((x) => (x.id === v.id ? v : x)) }).then(changed, (e) => onError(errorMessage(e)))}
          onDelete={() => {
            const rest = database.views.filter((x) => x.id !== pop.viewId)
            void api.updateDatabase(database.id, { views: rest }).then(() => (setViewId(rest[0].id), changed()), (e) => onError(errorMessage(e)))
          }}
        />
      )}
      {pop?.kind === 'export' && onExportPdfs && (
        <Popover anchor={pop.rect} onClose={() => setPop(null)} width={240}>
          {(['student', 'teacher'] as const).map((variant) => (
            <button
              key={variant}
              className="block-menu-item"
              onClick={() => {
                setPop(null)
                const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id)
                onExportPdfs(ids, variant)
                setSelected(new Set())
              }}
            >
              <FileDown size={14} /> {variant === 'student' ? 'Student PDFs' : 'PDFs with teacher notes'}
            </button>
          ))}
        </Popover>
      )}
    </div>
  )
}

// ---- table ------------------------------------------------------------------------

interface TableProps {
  columns: PropertyDef[]
  rows: DatabaseRow[]
  view: DatabaseViewDef
  database: DatabaseQuery['database']
  selected: Set<string>
  setSelected: (s: Set<string>) => void
  onChanged: () => void
  onError: (m: string) => void
  onHeader: (e: React.MouseEvent, prop: PropertyDef) => void
  onAddProperty: (e: React.MouseEvent) => void
  onNew: () => void
  onResize: (propId: string, width: number) => void
}

function Table(props: TableProps): React.JSX.Element {
  const { columns, rows, view, selected, setSelected } = props
  const [widths, setWidths] = useState<Record<string, number>>(view.widths)
  useEffect(() => setWidths(view.widths), [view.widths])
  const dragging = useRef<{ id: string; startX: number; startW: number } | null>(null)

  useEffect(() => {
    const move = (e: MouseEvent): void => {
      const d = dragging.current
      if (!d) return
      setWidths((w) => ({ ...w, [d.id]: Math.max(MIN_WIDTH, d.startW + e.clientX - d.startX) }))
    }
    const up = (e: MouseEvent): void => {
      const d = dragging.current
      if (!d) return
      dragging.current = null
      document.body.classList.remove('col-resizing')
      props.onResize(d.id, Math.max(MIN_WIDTH, d.startW + e.clientX - d.startX))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [props.onResize])

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id))
  // Shift-click selects every row from the last one clicked to this one, as in a file manager.
  const anchor = useRef<string | null>(null)
  const clickRow = (id: string, shift: boolean): void => {
    let next = new Set(selected)
    const from = anchor.current ? rows.findIndex((r) => r.id === anchor.current) : -1
    const to = rows.findIndex((r) => r.id === id)
    if (shift && from >= 0 && to >= 0) {
      // As in a file manager: the selection becomes the rows from the last plain click to this one.
      next = new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.id))
    } else {
      if (next.has(id)) next.delete(id)
      else next.add(id)
      anchor.current = id
    }
    setSelected(next)
  }
  const width = (p: PropertyDef): number => widths[p.id] ?? (p.id === 'title' ? 260 : p.type === 'checkbox' ? 100 : DEFAULT_WIDTH)

  return (
    <div className="db-table-wrap">
      <table className="db-table">
        <colgroup>
          <col style={{ width: 32 }} />
          {columns.map((p) => (
            <col key={p.id} style={{ width: width(p) }} />
          ))}
          <col style={{ width: 40 }} />
        </colgroup>
        <thead>
          <tr>
            <th className="db-select">
              <input
                type="checkbox"
                checked={allSelected}
                title="Select all (for PDF export)"
                onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
              />
            </th>
            {columns.map((p) => (
              <th key={p.id}>
                <button className="db-th" onClick={(e) => props.onHeader(e, p)}>
                  <TypeIcon type={p.type} /> <span>{p.name}</span>
                </button>
                <span
                  className="col-resize"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    dragging.current = { id: p.id, startX: e.clientX, startW: width(p) }
                    document.body.classList.add('col-resizing')
                  }}
                />
              </th>
            ))}
            <th>
              <button className="db-th db-add-prop" title="Add a property" onClick={props.onAddProperty}>
                <Plus size={15} />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={selected.has(r.id) ? 'selected' : ''}>
              <td className="db-select">
                <input
                  type="checkbox"
                  checked={selected.has(r.id)}
                  onChange={() => undefined}
                  onClick={(e) => clickRow(r.id, e.shiftKey)}
                />
              </td>
              {columns.map((p) => (
                <td key={p.id} className={p.id === 'title' ? 'db-title-cell' : ''}>
                  {p.id === 'title' && (
                    <span className="db-row-icon">
                      <PageIcon icon={r.icon} size={15} />
                    </span>
                  )}
                  <Cell database={props.database} prop={p} row={r} onChanged={props.onChanged} onError={props.onError} place="table" />
                  {p.id === 'title' && (
                    <button className="db-open" onClick={() => bridge.open(r.id)}>
                      Open
                    </button>
                  )}
                </td>
              ))}
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <button className="db-new-row" onClick={props.onNew}>
        <Plus size={15} /> New page
      </button>
      {view.filters.length > 0 && <div className="db-count">{rows.length} shown (filtered)</div>}
    </div>
  )
}

// ---- gallery ------------------------------------------------------------------------

interface GalleryProps {
  columns: PropertyDef[]
  rows: DatabaseRow[]
  view: DatabaseViewDef
  database: DatabaseQuery['database']
  onChanged: () => void
  onError: (m: string) => void
  onNew: () => void
}

function Gallery({ columns, rows, view, database, onChanged, onError, onNew }: GalleryProps): React.JSX.Element {
  const shown = columns.filter((p) => p.id !== 'title')
  return (
    <div className="db-gallery">
      {rows.map((r) => (
        <div key={r.id} className="db-card" onClick={() => bridge.open(r.id)}>
          {view.cardPreview !== false && (
            // The page's cover (as positioned on the page), or a plain card; no page icons here.
            <div className="db-card-cover">{r.cover && <img src={r.cover} alt="" style={{ objectPosition: `center ${r.coverY}%` }} />}</div>
          )}
          <div className="db-card-body">
            <div className="db-card-title">{displayTitle(r.title) || 'Untitled'}</div>
            {shown.map((p) => {
              const v = valueOf(p, r)
              if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) return null
              return (
                <div key={p.id} className="db-card-prop" onClick={(e) => e.stopPropagation()}>
                  <Cell database={database} prop={p} row={r} onChanged={onChanged} onError={onError} place="card" />
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <button className="db-card db-card-new" onClick={onNew}>
        <Plus size={18} /> New page
      </button>
    </div>
  )
}

// ---- filters --------------------------------------------------------------------------

function FilterPanel({
  anchor,
  view,
  properties,
  onChange,
  onClose
}: {
  anchor: DOMRect
  view: DatabaseViewDef
  properties: PropertyDef[]
  onChange: (f: ViewFilter[]) => void
  onClose: () => void
}): React.JSX.Element {
  const [filters, setFilters] = useState<ViewFilter[]>(view.filters)
  const update = (next: ViewFilter[]): void => {
    setFilters(next)
    onChange(next)
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={460}>
      {filters.length === 0 && <p className="menu-note">No filters. Every filter must match (AND).</p>}
      {filters.map((f, i) => {
        const prop = properties.find((p) => p.id === f.propertyId)
        if (!prop) return null
        const ops = opsFor(prop.type)
        const set = (patch: Partial<ViewFilter>): void => update(filters.map((x, j) => (j === i ? { ...x, ...patch } : x)))
        const needsValue = f.op !== 'isEmpty' && f.op !== 'isNotEmpty'
        return (
          <div key={i} className="panel-line">
            <span className="filter-where">{i === 0 ? 'Where' : 'and'}</span>
            <select
              value={f.propertyId}
              onChange={(e) => {
                const p = properties.find((x) => x.id === e.target.value)!
                set({ propertyId: p.id, op: opsFor(p.type)[0].op, value: null })
              }}
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select value={f.op} onChange={(e) => set({ op: e.target.value as ViewFilter['op'] })}>
              {ops.map((o) => (
                <option key={o.op} value={o.op}>
                  {o.label}
                </option>
              ))}
            </select>
            {needsValue &&
              (prop.options ? (
                <select value={String(f.value ?? '')} onChange={(e) => set({ value: e.target.value || null })}>
                  <option value="">Choose…</option>
                  {prop.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : prop.type === 'checkbox' ? (
                <select value={String(f.value ?? 'true')} onChange={(e) => set({ value: e.target.value === 'true' })}>
                  <option value="true">Ticked</option>
                  <option value="false">Not ticked</option>
                </select>
              ) : (
                <input
                  className="filter-value"
                  type={prop.type === 'date' ? 'date' : 'text'}
                  defaultValue={String(f.value ?? '')}
                  placeholder="Value"
                  onBlur={(e) => set({ value: prop.type === 'number' || prop.type === 'calculation' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              ))}
            <button className="line-remove" onClick={() => update(filters.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        )
      })}
      <button
        className="block-menu-item"
        onClick={() => update([...filters, { propertyId: 'title', op: 'contains', value: null }])}
      >
        <Plus size={14} /> Add a filter
      </button>
    </Popover>
  )
}

// ---- view menu (rename / delete a view) --------------------------------------------------

function ViewMenu({
  anchor,
  view,
  canDelete,
  onClose,
  onSave,
  onDelete
}: {
  anchor: DOMRect
  view: DatabaseViewDef
  canDelete: boolean
  onClose: () => void
  onSave: (v: DatabaseViewDef) => void
  onDelete: () => void
}): React.JSX.Element {
  const [name, setName] = useState(view.name)
  const done = (): void => {
    if (name.trim() && name !== view.name) onSave({ ...view, name: name.trim() })
    onClose()
  }
  return (
    <Popover anchor={anchor} onClose={done} width={220}>
      <input className="cell-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && done()} />
      {(['table', 'gallery'] as const).map((type) => (
        <button key={type} className="block-menu-item" onClick={() => (onSave(type === view.type ? view : { ...view, type, cardPreview: type === 'gallery' }), onClose())}>
          Show as {type}
          {view.type === type && <span className="block-menu-check">✓</span>}
        </button>
      ))}
      {canDelete && (
        <button className="block-menu-item danger" onClick={() => (onDelete(), onClose())}>
          Delete view
        </button>
      )}
    </Popover>
  )
}

// ---- inline database title ---------------------------------------------------------------

function InlineTitle({ databaseId, title, onSaved, onError }: { databaseId: string; title: string; onSaved: () => void; onError: (m: string) => void }): React.JSX.Element {
  const [value, setValue] = useState(title)
  useEffect(() => setValue(title), [title])
  return (
    <input
      className="db-inline-title"
      value={value}
      placeholder="Untitled database"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== title && void api.updateDatabase(databaseId, { title: value }).then(onSaved, (e) => onError(errorMessage(e)))}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export { Tag }
