// Ctrl+P: jump to any page by typing part of its title. Ignores accents and case.
// Full-text search inside pages comes with the editor in phase 2.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PageSummary } from '@shared/types'
import { ancestry, displayTitle, fold } from '../tree'

interface Props {
  pages: PageSummary[]
  onOpen: (id: string) => void
  onClose: () => void
}

export function QuickFind({ pages, onOpen, onClose }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const results = useMemo(() => {
    const q = fold(query.trim())
    const matches = q ? pages.filter((p) => fold(p.title).includes(q)) : pages
    // Titles that start with the query come first.
    return matches
      .map((p) => ({ p, starts: q ? fold(p.title).startsWith(q) : false }))
      .sort((a, b) => Number(b.starts) - Number(a.starts) || a.p.title.localeCompare(b.p.title))
      .slice(0, 50)
      .map((r) => r.p)
  }, [pages, query])

  useEffect(() => setIndex(0), [query])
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
          placeholder="Search page titles"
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
          {results.map((p, i) => {
            const path = ancestry(pages, p.parentId)
              .map((a) => displayTitle(a.title))
              .join(' / ')
            return (
              <button
                key={p.id}
                className={`find-row${i === index ? ' selected' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(p.id)}
              >
                <span className="find-icon">{p.icon ?? '📄'}</span>
                <span className="find-title">{displayTitle(p.title)}</span>
                {path && <span className="find-path">{path}</span>}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
