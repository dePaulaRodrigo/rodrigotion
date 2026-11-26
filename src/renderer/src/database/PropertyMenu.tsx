// The menu of a column header: rename, change type, calculation settings,
// sort, filter, hide, delete. Also the "+" menu that adds a property.

import { useEffect, useState } from 'react'
import type { CalculationKind, Database, DatabaseSummary, PropertyDef, PropertyType } from '@shared/types'
import { api, errorMessage } from '../api'
import { ADDABLE, CALCULATIONS, TYPE_LABEL, TypeIcon } from './model'
import { Popover } from './Popover'

interface MenuProps {
  anchor: DOMRect
  database: Database
  prop: PropertyDef
  onClose: () => void
  onChanged: () => void
  onError: (m: string) => void
  onSort: (direction: 'asc' | 'desc') => void
  onFilter: () => void
  onHide: () => void
}

export function PropertyMenu({ anchor, database, prop, onClose, onChanged, onError, onSort, onFilter, onHide }: MenuProps): React.JSX.Element {
  const [name, setName] = useState(prop.name)
  const [typeOpen, setTypeOpen] = useState<DOMRect | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn()
      onChanged()
    } catch (e) {
      onError(errorMessage(e))
    }
  }
  const rename = (): void => {
    if (name.trim() && name !== prop.name) void run(() => api.updateProperty(database.id, prop.id, { name }))
  }
  const checkboxes = database.properties.filter((p) => p.type === 'checkbox')

  return (
    <Popover
      anchor={anchor}
      onClose={() => {
        rename()
        onClose()
      }}
      width={250}
    >
      <input
        className="cell-input"
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            rename()
            onClose()
          }
        }}
      />
      {prop.type !== 'title' && prop.type !== 'relation' && (
        <button className="block-menu-item" onClick={(e) => setTypeOpen(e.currentTarget.getBoundingClientRect())}>
          <TypeIcon type={prop.type} /> Type: {TYPE_LABEL[prop.type]} <span className="block-menu-arrow">›</span>
        </button>
      )}
      {prop.type === 'number' && (
        <button
          className="block-menu-item"
          onClick={() => void run(() => api.updateProperty(database.id, prop.id, { numberFormat: prop.numberFormat === 'percent' ? 'plain' : 'percent' }))}
        >
          Show as {prop.numberFormat === 'percent' ? 'plain number' : 'percentage'}
        </button>
      )}
      {prop.type === 'calculation' && (
        <div className="menu-section">
          <div className="block-menu-heading">Calculates</div>
          {CALCULATIONS.map((c) => (
            <button
              key={c.kind}
              className="block-menu-item"
              onClick={() => void run(() => api.updateProperty(database.id, prop.id, { calculation: { kind: c.kind as CalculationKind } }))}
            >
              {c.label}
              {prop.calculation?.kind === c.kind && <span className="block-menu-check">✓</span>}
            </button>
          ))}
          {prop.calculation?.kind !== 'relationCount' && checkboxes.length > 0 && (
            <>
              <div className="block-menu-heading">Checkboxes counted (none ticked = all)</div>
              {checkboxes.map((c) => {
                const ids = prop.calculation?.propertyIds ?? []
                const on = ids.includes(c.id)
                return (
                  <button
                    key={c.id}
                    className="block-menu-item"
                    onClick={() =>
                      void run(() =>
                        api.updateProperty(database.id, prop.id, {
                          calculation: { kind: prop.calculation?.kind ?? 'checkedShare', propertyIds: on ? ids.filter((i) => i !== c.id) : [...ids, c.id] }
                        })
                      )
                    }
                  >
                    {c.name}
                    {on && <span className="block-menu-check">✓</span>}
                  </button>
                )
              })}
            </>
          )}
        </div>
      )}
      <div className="menu-divider" />
      <button className="block-menu-item" onClick={() => (onSort('asc'), onClose())}>
        ↑ Sort ascending
      </button>
      <button className="block-menu-item" onClick={() => (onSort('desc'), onClose())}>
        ↓ Sort descending
      </button>
      <button className="block-menu-item" onClick={() => (onFilter(), onClose())}>
        ⏷ Filter
      </button>
      {prop.id !== 'title' && (
        <>
          <button className="block-menu-item" onClick={() => (onHide(), onClose())}>
            Hide in this view
          </button>
          {confirmDelete ? (
            <button className="block-menu-item danger" onClick={() => void run(() => api.deleteProperty(database.id, prop.id)).then(onClose)}>
              Click again to delete "{prop.name}" and its values
            </button>
          ) : (
            <button className="block-menu-item danger" onClick={() => setConfirmDelete(true)}>
              Delete property
            </button>
          )}
        </>
      )}
      {typeOpen && (
        <Popover anchor={typeOpen} onClose={() => setTypeOpen(null)} width={220}>
          {ADDABLE.filter((t) => t !== 'relation').map((t) => (
            <button
              key={t}
              className="block-menu-item"
              onClick={() => {
                setTypeOpen(null)
                void run(() => api.updateProperty(database.id, prop.id, { type: t }))
              }}
            >
              <TypeIcon type={t} /> {TYPE_LABEL[t]}
              {prop.type === t && <span className="block-menu-check">✓</span>}
            </button>
          ))}
        </Popover>
      )}
    </Popover>
  )
}

interface AddProps {
  anchor: DOMRect
  database: Database
  onClose: () => void
  onAdded: () => void
  onError: (m: string) => void
}

export function AddPropertyMenu({ anchor, database, onClose, onAdded, onError }: AddProps): React.JSX.Element {
  const [relationFor, setRelationFor] = useState(false)
  const [targets, setTargets] = useState<DatabaseSummary[]>([])
  useEffect(() => {
    if (relationFor) api.listDatabases().then(setTargets, () => undefined)
  }, [relationFor])
  const add = async (type: PropertyType, extra: Parameters<typeof api.addProperty>[3] = {}): Promise<void> => {
    try {
      await api.addProperty(database.id, type, TYPE_LABEL[type] === 'Calculation' ? 'Progress' : TYPE_LABEL[type], extra)
      onAdded()
      onClose()
    } catch (e) {
      onError(errorMessage(e))
    }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} width={240}>
      {!relationFor ? (
        <>
          <div className="block-menu-heading">New property</div>
          {ADDABLE.map((t) => (
            <button key={t} className="block-menu-item" onClick={() => (t === 'relation' ? setRelationFor(true) : void add(t))}>
              <TypeIcon type={t} /> {TYPE_LABEL[t]}
            </button>
          ))}
        </>
      ) : (
        <>
          <div className="block-menu-heading">Link to which database?</div>
          {targets.map((t) => (
            <button key={t.id} className="block-menu-item" onClick={() => void add('relation', { relationDatabaseId: t.id, twoWay: true })}>
              {t.title}
              {t.id === database.id && <span className="block-menu-check">this one</span>}
            </button>
          ))}
          <p className="menu-note">Two-way: the other database gets a matching column.</p>
        </>
      )}
    </Popover>
  )
}
