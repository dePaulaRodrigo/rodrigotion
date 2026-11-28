// Page history: the list of saved versions on the right, the selected version
// on the left with what changed highlighted. Versions can be restored, never edited.

import { useEffect, useMemo, useState } from 'react'
import type { HistoryEntry, HistoryVersion } from '@shared/types'
import { api, errorMessage } from '../api'
import { diffVersions } from '../historyDiff'
import { displayTitle } from '../tree'
import { PageIcon } from '../icons'

interface Props {
  pageId: string
  onClose: () => void
  onRestored: () => void
  onError: (message: string) => void
}

const REASON: Record<HistoryEntry['reason'], string> = {
  baseline: 'Before edits',
  edit: 'Edited',
  restore: 'Restored an older version',
  claude: 'Edited by Claude'
}

function when(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86_400_000)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`
}

export function HistoryPanel({ pageId, onClose, onRestored, onError }: Props): React.JSX.Element {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [version, setVersion] = useState<HistoryVersion | null>(null)

  useEffect(() => {
    // Close the current editing session first, so the latest typing is listed too.
    api
      .endEditingSession(pageId)
      .then(() => api.listHistory(pageId))
      .then((list) => {
        setEntries(list)
        setSelected(list[0]?.id ?? null)
      })
      .catch((e) => onError(errorMessage(e)))
  }, [pageId, onError])

  useEffect(() => {
    if (selected === null) return setVersion(null)
    api.getHistoryVersion(selected).then(setVersion, (e) => onError(errorMessage(e)))
  }, [selected, onError])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const lines = useMemo(
    () => (version ? diffVersions(version.previousContent, version.content) : []),
    [version]
  )
  const isLatest = entries !== null && entries[0]?.id === selected

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="history-panel" role="dialog" aria-label="Page history">
        <div className="history-preview">
          {version ? (
            <>
              <div className="history-preview-title">
                {version.icon && <><PageIcon icon={version.icon} size={18} /> </>}
                {displayTitle(version.title)}
              </div>
              {lines.length === 0 && <p className="history-empty">This version has no text.</p>}
              {lines.map((line, i) => (
                <div
                  key={i}
                  className={`history-line type-${line.block.type} level-${line.block.level} status-${line.status}`}
                  style={{ marginLeft: line.block.depth * 24 }}
                >
                  {line.pieces.map((p, k) => (
                    <span key={k} className={`piece-${p.kind}`}>
                      {p.text}
                    </span>
                  ))}
                  {line.pieces.every((p) => p.text === '') && <span className="piece-blank">&nbsp;</span>}
                </div>
              ))}
            </>
          ) : (
            <p className="history-empty">{entries?.length === 0 ? 'No history yet for this page.' : 'Loading…'}</p>
          )}
        </div>
        <div className="history-side">
          <div className="history-side-head">
            <span>Page history</span>
            <button className="link-button" onClick={onClose}>
              Close
            </button>
          </div>
          <div className="history-list">
            {entries?.map((e) => (
              <button
                key={e.id}
                className={`history-item${e.id === selected ? ' selected' : ''}`}
                onClick={() => setSelected(e.id)}
              >
                <span className="history-when">{when(e.ts)}</span>
                <span className={`history-who${e.actor === 'claude' ? ' claude' : ''}`}>
                  {e.actor === 'claude' ? 'Claude' : 'You'} · {REASON[e.reason]}
                </span>
              </button>
            ))}
          </div>
          <div className="history-foot">
            <p>Green: added. Red: removed. Versions are kept for 30 days and can't be edited.</p>
            <button
              className="primary-button"
              disabled={!version || isLatest}
              onClick={() =>
                version &&
                api.restoreHistory(version.id).then(
                  () => {
                    onRestored()
                    onClose()
                  },
                  (e) => onError(errorMessage(e))
                )
              }
            >
              {isLatest ? 'This is the current version' : 'Restore this version'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
