// "Move to…": choose the page another page (or database) should go inside.
// The page itself and the pages inside it are left out of the list, since a
// page can't go inside itself.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { PageSummary } from '@shared/types'
import { ancestry, displayTitle } from '../tree'
import { ChevronsLeft, PageIcon } from '../icons'

interface Props {
  pages: PageSummary[]
  pageId: string
  onMove: (parentId: string | null) => void
  onClose: () => void
}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function MovePicker({ pages, pageId, onMove, onClose }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const moving = pages.find((p) => p.id === pageId)

  // The page and everything inside it can't be a destination.
  const blocked = useMemo(() => {
    const out = new Set([pageId])
    let grew = true
    while (grew) {
      grew = false
      for (const p of pages) if (p.parentId && out.has(p.parentId) && !out.has(p.id)) (out.add(p.id), (grew = true))
    }
    return out
  }, [pages, pageId])

  const choices = useMemo(() => {
    const q = fold(query.trim())
    const list = pages
      .filter((p) => !blocked.has(p.id) && p.kind !== 'database' && (!q || fold(p.title).includes(q)))
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, 80)
      .map((p) => ({ id: p.id as string | null, page: p }))
    return !q && moving?.parentId !== null ? [{ id: null, page: null }, ...list] : list
  }, [pages, blocked, query, moving])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (i: number): void => {
    const c = choices[i]
    if (!c) return
    onMove(c.id)
    onClose()
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel quickfind" role="dialog" aria-label="Move to">
        <input
          className="panel-search"
          autoFocus
          placeholder={`Move "${displayTitle(moving?.title ?? '')}" to…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(i + 1, choices.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') choose(index)
          }}
        />
        <div className="panel-list" ref={listRef}>
          {choices.length === 0 && <div className="panel-empty">No pages found</div>}
          {choices.map((c, i) => {
            const path = c.page
              ? ancestry(pages, c.page.parentId)
                  .map((a) => displayTitle(a.title))
                  .join(' / ')
              : ''
            return (
              <button
                key={c.id ?? 'top'}
                className={`find-row${i === index ? ' selected' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(i)}
              >
                <span className="find-icon">{c.page ? <PageIcon icon={c.page.icon} /> : <ChevronsLeft size={16} strokeWidth={1.6} />}</span>
                <span className="find-main">
                  <span className="find-line">
                    <span className="find-title">{c.page ? displayTitle(c.page.title) : 'Top level (no page above it)'}</span>
                    {path && <span className="find-path">{path}</span>}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
