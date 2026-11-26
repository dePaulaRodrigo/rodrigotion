// One property value: shown in a table cell, a gallery card or a row page's
// property list, and edited in place (a click opens the right editor for the type).

import { useEffect, useMemo, useState } from 'react'
import type { Database, DatabaseRow, PropertyDef, PropertyValue, SelectOption } from '@shared/types'
import { api, errorMessage } from '../api'
import { bridge } from '../bridge'
import { displayTitle, fold } from '../tree'
import { PageIcon } from '../icons'
import { COLORS, formatDate, formatNumber, Tag } from './model'
import { Popover } from './Popover'

interface Props {
  database: Database
  prop: PropertyDef
  row: DatabaseRow
  onChanged: () => void
  onError: (message: string) => void
  /** Where it's shown: affects how much space values take. */
  place: 'table' | 'card' | 'page'
}

export function valueOf(prop: PropertyDef, row: DatabaseRow): PropertyValue {
  if (prop.id === 'title') return row.title
  if (prop.id in row.computed) return row.computed[prop.id]
  return row.props[prop.id] ?? null
}

export function Cell({ database, prop, row, onChanged, onError, place }: Props): React.JSX.Element {
  const [editing, setEditing] = useState<DOMRect | null>(null)
  const value = valueOf(prop, row)

  const save = async (v: PropertyValue): Promise<void> => {
    try {
      await api.setRowProp(row.id, prop.id, v)
      onChanged()
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const open = (e: React.MouseEvent): void => setEditing((e.currentTarget as HTMLElement).getBoundingClientRect())
  const readOnly = prop.type === 'createdTime' || prop.type === 'editedTime' || prop.type === 'calculation'

  // ---- display ----
  let shown: React.ReactNode = null
  switch (prop.type) {
    case 'title':
      shown = <span className={row.title.trim() ? '' : 'empty-value'}>{displayTitle(row.title)}</span>
      break
    case 'checkbox':
      return <CheckboxCell checked={value === true} place={place} onToggle={(v) => void save(v)} />
    case 'select':
    case 'status': {
      const option = prop.options?.find((o) => o.id === value)
      shown = option ? <Tag option={option} /> : null
      break
    }
    case 'multiSelect': {
      const ids = Array.isArray(value) ? value.filter((id) => prop.options?.some((o) => o.id === id)) : []
      shown = ids.length ? ids.map((id) => <Tag key={id} option={prop.options?.find((o) => o.id === id)} />) : null
      break
    }
    case 'relation':
      shown = Array.isArray(value) && value.length ? <RelationChips ids={value} /> : null
      break
    case 'date':
    case 'createdTime':
    case 'editedTime':
      shown = formatDate(value)
      break
    case 'number':
      shown = formatNumber(prop, value)
      break
    case 'url':
      shown =
        typeof value === 'string' && value ? (
          <a
            href={/^[a-z]+:/i.test(value) ? value : `https://${value}`}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            {value}
          </a>
        ) : null
      break
    case 'calculation':
      if (prop.calculation?.kind === 'checkedShare') {
        const share = typeof value === 'number' ? value : null
        shown =
          share === null ? null : (
            <span className="progress">
              <span className="progress-bar">
                <span style={{ width: `${Math.round(share * 100)}%` }} />
              </span>
              {Math.round(share * 100)}%
            </span>
          )
      } else shown = typeof value === 'number' ? String(value) : ''
      break
    default:
      shown = typeof value === 'string' ? value : ''
  }

  const empty = shown === null || shown === '' || (Array.isArray(shown) && shown.length === 0)
  return (
    <>
      <div
        className={`cell cell-${place} cell-${prop.type}${readOnly ? ' read-only' : ''}`}
        onClick={readOnly ? undefined : open}
        role={readOnly ? undefined : 'button'}
      >
        {empty && place === 'page' && !readOnly ? <span className="empty-value">Empty</span> : shown}
      </div>
      {editing && !readOnly && (
        <Editor
          anchor={editing}
          database={database}
          prop={prop}
          value={value}
          onSave={save}
          onClose={() => setEditing(null)}
          onError={onError}
          onChanged={onChanged}
        />
      )}
    </>
  )
}

/** Ticks at once; the saved value arrives a moment later. */
function CheckboxCell({ checked, place, onToggle }: { checked: boolean; place: string; onToggle: (v: boolean) => void }): React.JSX.Element {
  const [on, setOn] = useState(checked)
  useEffect(() => setOn(checked), [checked])
  return (
    <div className={`cell cell-${place} cell-checkbox`}>
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          setOn(e.target.checked)
          onToggle(e.target.checked)
        }}
      />
    </div>
  )
}

function RelationChips({ ids }: { ids: string[] }): React.JSX.Element {
  const [titles, setTitles] = useState<Record<string, { title: string; icon: string | null }>>({})
  useEffect(() => {
    let cancelled = false
    Promise.all(ids.map((id) => api.getPage(id))).then((pages) => {
      if (cancelled) return
      setTitles(Object.fromEntries(pages.filter(Boolean).map((p) => [p!.id, { title: p!.title, icon: p!.icon }])))
    }, () => undefined)
    return () => {
      cancelled = true
    }
  }, [ids.join(',')])
  return (
    <>
      {ids.map((id) => (
        <button
          key={id}
          className="relation-chip"
          onClick={(e) => {
            e.stopPropagation()
            bridge.open(id)
          }}
        >
          <PageIcon icon={titles[id]?.icon} size={13} /> {displayTitle(titles[id]?.title ?? '…')}
        </button>
      ))}
    </>
  )
}

// ---- editors ------------------------------------------------------------------

interface EditorProps {
  anchor: DOMRect
  database: Database
  prop: PropertyDef
  value: PropertyValue
  onSave: (v: PropertyValue) => Promise<void>
  onClose: () => void
  onError: (m: string) => void
  onChanged: () => void
}

function Editor(props: EditorProps): React.JSX.Element {
  const { prop } = props
  if (prop.type === 'select' || prop.type === 'status' || prop.type === 'multiSelect') return <ChoiceEditor {...props} />
  if (prop.type === 'relation') return <RelationEditor {...props} />
  return <TextEditor {...props} />
}

function TextEditor({ anchor, prop, value, onSave, onClose }: EditorProps): React.JSX.Element {
  const initial = value === null || value === undefined ? '' : String(value)
  const [text, setText] = useState(prop.type === 'date' ? initial.slice(0, 10) : initial)
  const commit = (): void => {
    let v: PropertyValue = text
    if (prop.type === 'number') {
      const n = parseFloat(text.replace(',', '.'))
      v = text.trim() === '' ? null : Number.isFinite(n) ? n : null
    }
    if (prop.type === 'date') v = text || null
    if (v !== value) void onSave(v)
    onClose()
  }
  return (
    <Popover anchor={new DOMRect(anchor.left, anchor.top - 4, anchor.width, 0)} onClose={commit} width={Math.max(anchor.width, 240)}>
      {prop.type === 'title' || prop.type === 'text' ? (
        <textarea
          className="cell-input"
          autoFocus
          rows={prop.type === 'title' ? 1 : 3}
          value={text}
          onChange={(e) => setText(prop.type === 'title' ? e.target.value.replace(/[\r\n]+/g, ' ') : e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              commit()
            }
          }}
        />
      ) : (
        <input
          className="cell-input"
          autoFocus
          type={prop.type === 'date' ? 'date' : prop.type === 'number' ? 'text' : 'text'}
          inputMode={prop.type === 'number' ? 'decimal' : undefined}
          value={text}
          placeholder={prop.type === 'url' ? 'https://' : ''}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      )}
      {prop.type === 'date' && text && (
        <button className="link-button clear-date" onClick={() => setText('')}>
          Clear date
        </button>
      )}
    </Popover>
  )
}

function ChoiceEditor({ anchor, database, prop, value, onSave, onClose, onError, onChanged }: EditorProps): React.JSX.Element {
  const multi = prop.type === 'multiSelect'
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<SelectOption[]>(prop.options ?? [])
  const [selected, setSelected] = useState<string[]>(Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
  const [editingOption, setEditingOption] = useState<{ option: SelectOption; rect: DOMRect } | null>(null)
  const shown = options.filter((o) => fold(o.name).includes(fold(query)))
  const exact = options.some((o) => fold(o.name) === fold(query.trim()))

  const choose = async (id: string): Promise<void> => {
    if (multi) {
      const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
      setSelected(next)
      await onSave(next)
    } else {
      const next = selected[0] === id ? null : id
      setSelected(next ? [next] : [])
      await onSave(next)
      onClose()
    }
  }
  const create = async (): Promise<void> => {
    const name = query.trim()
    if (!name) return
    try {
      const o = await api.addOption(database.id, prop.id, name)
      setOptions((list) => (list.some((x) => x.id === o.id) ? list : [...list, o]))
      setQuery('')
      await choose(o.id)
    } catch (e) {
      onError(errorMessage(e))
    }
  }
  const saveOptions = async (next: SelectOption[]): Promise<void> => {
    setOptions(next)
    try {
      await api.updateProperty(database.id, prop.id, { options: next })
      onChanged()
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  return (
    <Popover anchor={anchor} onClose={onClose} width={280}>
      <div className="choice-selected">
        {selected.map((id) => (
          <span key={id} className="choice-chip">
            <Tag option={options.find((o) => o.id === id)} />
            <button onClick={() => void choose(id)} title="Remove">
              ×
            </button>
          </span>
        ))}
        <input
          autoFocus
          className="choice-search"
          placeholder={options.length ? 'Search or create an option' : 'Type to create an option'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (shown.length === 1 && !(!exact && query.trim())) void choose(shown[0].id)
              else void create()
            }
          }}
        />
      </div>
      <div className="choice-list">
        {shown.map((o) => (
          <div key={o.id} className="choice-row">
            <button className="choice-pick" onClick={() => void choose(o.id)}>
              <Tag option={o} />
              {selected.includes(o.id) && <span className="choice-check">✓</span>}
            </button>
            <button
              className="choice-more"
              title="Colour, rename, delete"
              onClick={(e) => setEditingOption({ option: o, rect: e.currentTarget.getBoundingClientRect() })}
            >
              ⋯
            </button>
          </div>
        ))}
        {query.trim() && !exact && (
          <button className="choice-create" onClick={() => void create()}>
            Create <Tag option={{ id: '', name: query.trim(), color: 'gray' }} />
          </button>
        )}
      </div>
      {editingOption && (
        <Popover anchor={editingOption.rect} onClose={() => setEditingOption(null)} width={200}>
          <input
            className="cell-input"
            defaultValue={editingOption.option.name}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const name = e.currentTarget.value.trim()
                if (name) void saveOptions(options.map((o) => (o.id === editingOption.option.id ? { ...o, name } : o)))
                setEditingOption(null)
              }
            }}
          />
          <div className="color-list">
            {COLORS.map((c) => (
              <button
                key={c}
                className="color-row"
                onClick={() => {
                  void saveOptions(options.map((o) => (o.id === editingOption.option.id ? { ...o, color: c } : o)))
                  setEditingOption(null)
                }}
              >
                <span className="tag" data-tag-color={c}>
                  {c === 'default' ? 'Default' : c[0].toUpperCase() + c.slice(1)}
                </span>
                {editingOption.option.color === c && <span className="choice-check">✓</span>}
              </button>
            ))}
          </div>
          <button
            className="block-menu-item danger"
            onClick={() => {
              void saveOptions(options.filter((o) => o.id !== editingOption.option.id))
              setEditingOption(null)
            }}
          >
            Delete option
          </button>
        </Popover>
      )}
    </Popover>
  )
}

function RelationEditor({ anchor, prop, value, onSave, onClose, onError }: EditorProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<DatabaseRow[] | null>(null)
  const [selected, setSelected] = useState<string[]>(Array.isArray(value) ? value : [])
  useEffect(() => {
    if (!prop.relation) return
    api.queryDatabase(prop.relation.databaseId, null).then(
      (q) => setRows(q.rows),
      (e) => onError(errorMessage(e))
    )
  }, [prop.relation, onError])
  const shown = useMemo(
    () => (rows ?? []).filter((r) => fold(r.title).includes(fold(query))).sort((a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id))),
    [rows, query, selected]
  )
  const toggle = (id: string): void => {
    const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
    setSelected(next)
    void onSave(next)
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={300}>
      <input autoFocus className="cell-input" placeholder="Search pages to link" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="choice-list">
        {rows === null && <div className="panel-empty">Loading…</div>}
        {rows !== null && shown.length === 0 && <div className="panel-empty">No pages</div>}
        {shown.slice(0, 100).map((r) => (
          <button key={r.id} className="choice-pick relation-pick" onClick={() => toggle(r.id)}>
            <PageIcon icon={r.icon} size={14} /> {displayTitle(r.title)}
            {selected.includes(r.id) && <span className="choice-check">✓</span>}
          </button>
        ))}
      </div>
    </Popover>
  )
}
