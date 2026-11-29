// The page outline, as in Notion: on pages with a few headings, short lines at
// the right edge (one per heading, longer for bigger headings). Pointing at
// them opens the list of headings; a click scrolls to that heading. The line
// of the part being read is darker (blue in the list).

import { useEffect, useRef, useState } from 'react'

export interface OutlineHeading {
  /** The heading block's id (its element is [data-id=…] in the editor). */
  id: string
  level: number
  text: string
}

/** Fewer headings than this and the page needs no outline. */
export const OUTLINE_MIN = 3

interface Props {
  headings: OutlineHeading[]
  /** The scrolling box the page is in. */
  scroller: HTMLElement | null
}

const blockOf = (id: string): HTMLElement | null => document.querySelector(`.editor-wrap [data-id="${CSS.escape(id)}"]`)

export function PageOutline({ headings, scroller }: Props): React.JSX.Element | null {
  const [active, setActive] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // The heading being read: the last one whose top has passed near the top.
  useEffect(() => {
    if (!scroller) return
    let frame = 0
    const update = (): void => {
      frame = 0
      const top = scroller.getBoundingClientRect().top + 90
      let current: string | null = headings[0]?.id ?? null
      for (const h of headings) {
        const el = blockOf(h.id)
        if (el && el.getBoundingClientRect().top <= top) current = h.id
      }
      setActive(current)
    }
    const onScroll = (): void => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [scroller, headings])

  if (headings.length < OUTLINE_MIN) return null
  const top = Math.min(...headings.map((h) => h.level))

  const go = (id: string): void => {
    const el = blockOf(id)
    if (!el || !scroller) return
    const y = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 24
    scroller.scrollTo({ top: y, behavior: 'smooth' })
    setActive(id)
  }
  const show = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }
  const hide = (): void => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 200)
  }

  return (
    <nav className={`page-outline${open ? ' open' : ''}`} aria-label="Page outline" onMouseEnter={show} onMouseLeave={hide}>
      <div className="page-outline-lines" aria-hidden="true">
        {headings.map((h) => (
          <span key={h.id} className={`page-outline-line level-${Math.min(3, h.level - top + 1)}${h.id === active ? ' active' : ''}`} />
        ))}
      </div>
      {open && (
        <div className="page-outline-panel">
          {headings.map((h) => (
            <button
              key={h.id}
              className={`page-outline-item level-${Math.min(3, h.level - top + 1)}${h.id === active ? ' active' : ''}`}
              onClick={() => go(h.id)}
              title={h.text}
            >
              <span>{h.text || 'Untitled heading'}</span>
            </button>
          ))}
        </div>
      )}
    </nav>
  )
}

/** The headings in a list of editor blocks, in page order (nested ones too). */
export function outlineOf(blocks: unknown): OutlineHeading[] {
  const out: OutlineHeading[] = []
  const text = (content: unknown): string =>
    Array.isArray(content)
      ? (content as { text?: string; content?: unknown }[]).map((n) => (typeof n.text === 'string' ? n.text : text(n.content))).join('')
      : ''
  const walk = (list: unknown): void => {
    if (!Array.isArray(list)) return
    for (const b of list as { id: string; type: string; props?: { level?: number }; content?: unknown; children?: unknown }[]) {
      if (b.type === 'heading') out.push({ id: b.id, level: Number(b.props?.level ?? 1), text: text(b.content).trim() })
      walk(b.children)
    }
  }
  walk(blocks)
  return out
}
