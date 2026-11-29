// The trash: restore a page, or delete it for good. Pages left here are deleted
// automatically after the number of days set in settings (30 by default).

import { useEffect, useState } from 'react'
import type { TrashItem } from '@shared/types'
import { api, errorMessage } from '../api'
import { displayTitle, fold } from '../tree'
import { PageIcon } from '../icons'

interface Props {
  onClose: () => void
  onChanged: () => void
  onError: (message: string) => void
}

/** `confirming` value while "Empty trash" waits for its confirmation. */
const EMPTY = '\u0000empty'

export function TrashPanel({ onClose, onChanged, onError }: Props): React.JSX.Element {
  const [items, setItems] = useState<TrashItem[] | null>(null)
  const [filter, setFilter] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)

  const load = (): void => {
    api.listTrash().then(setItems, (e) => onError(errorMessage(e)))
  }
  useEffect(load, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
      setConfirming(null)
      load()
      onChanged()
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const shown = (items ?? []).filter((i) => fold(i.title).includes(fold(filter)))
  const total = (items ?? []).reduce((n, i) => n + 1 + i.descendantCount, 0)

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel trash-panel">
        <input
          className="panel-search"
          autoFocus
          placeholder="Search pages in the trash"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="panel-list">
          {items === null && <div className="panel-empty">Loading…</div>}
          {items !== null && shown.length === 0 && <div className="panel-empty">The trash is empty</div>}
          {shown.map((item) => (
            <div key={item.id} className="trash-row">
              <span className="trash-icon"><PageIcon icon={item.icon} /></span>
              <span className="trash-title">
                {displayTitle(item.title)}
                {item.descendantCount > 0 && (
                  <span className="trash-meta">
                    {' '}
                    + {item.descendantCount} {item.descendantCount === 1 ? 'page' : 'pages'} inside
                  </span>
                )}
                <span className="trash-meta">
                  {' · '}deleted in {item.daysLeft} {item.daysLeft === 1 ? 'day' : 'days'}
                </span>
              </span>
              <button className="small-button" onClick={() => run(() => api.restorePage(item.id))}>
                Restore
              </button>
              {confirming === item.id ? (
                <button className="small-button danger" onClick={() => run(() => api.deleteForever(item.id))}>
                  Confirm delete
                </button>
              ) : (
                <button className="small-button" onClick={() => setConfirming(item.id)}>
                  Delete forever
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="panel-footer trash-footer">
          {confirming !== EMPTY && <span>Pages in the trash are deleted automatically after 30 days.</span>}
          {items !== null && items.length > 0 &&
            (confirming === EMPTY ? (
              <span className="trash-empty-confirm">
                Delete all {total} {total === 1 ? 'page' : 'pages'} forever?
                <button className="small-button danger" onClick={() => run(async () => void (await api.emptyTrash()))}>
                  Empty trash
                </button>
                <button className="small-button" onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button className="small-button" onClick={() => setConfirming(EMPTY)}>
                Empty trash
              </button>
            ))}
        </div>
      </div>
    </div>
  )
}
