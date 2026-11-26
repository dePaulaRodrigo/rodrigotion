// Ctrl+P: find a page by its title or by text inside it. Accents and case are ignored.

import { useEffect, useRef, useState } from 'react'
import type { PageSummary, SearchResult } from '@shared/types'
import { api } from '../api'
import { ancestry, displayTitle } from '../tree'
import { PageIcon } from '../icons'

interface Props {
  pages: PageSummary[]
  onOpen: (id: string) => void
  onClose: () => void
}

export function QuickFind({ pages, onOpen, onClose }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  // Empty box: list pages alphabetically. Otherwise ask the core, after a short pause.
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults(
        [...pages]
          .sort((a, b) => a.title.localeCompare(b.title))
          .slice(0, 50)
          .map((p) => ({ id: p.id, parentId: p.parentId, title: p.title, icon: p.icon, snippet: null, inTitle: true }))
      )
      return
    }
    let cancelled = false
    const t = setTimeout(() => {
      api.search(q).then((r) => !cancelled && setResults(r), () => undefined)
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [query, pages])

  useEffect(() => setIndex(0), [results])
  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (id: string | undefined): void => {
    if (!id) return
    onOpen(id)
    onClose()
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel quickfind">
        <input
          className="panel-search"
          autoFocus
          placeholder="Search titles and text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(i + 1, results.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') choose(results[index]?.id)
          }}
        />
        <div className="panel-list" ref={listRef}>
          {results.length === 0 && <div className="panel-empty">No pages found</div>}
          {results.map((r, i) => {
            const path = ancestry(pages, r.parentId)
              .map((a) => displayTitle(a.title))
              .join(' / ')
            return (
              <button
                key={r.id}
                className={`find-row${i === index ? ' selected' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(r.id)}
              >
                <span className="find-icon"><PageIcon icon={r.icon} /></span>
                <span className="find-main">
                  <span className="find-line">
                    <span className="find-title">{displayTitle(r.title)}</span>
                    {path && <span className="find-path">{path}</span>}
                  </span>
                  {r.snippet && <span className="find-snippet">{r.snippet}</span>}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
