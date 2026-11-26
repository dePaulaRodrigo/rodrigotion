// A floating box placed under (or above) an element, closing on Escape or an outside click.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface Props {
  anchor: DOMRect
  onClose: () => void
  children: ReactNode
  width?: number
  className?: string
}

export function Popover({ anchor, onClose, children, width = 260, className = '' }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 4 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const h = el.offsetHeight
    const below = anchor.bottom + 4 + h <= window.innerHeight - 8
    setPos({
      left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)),
      top: below ? anchor.bottom + 4 : Math.max(8, anchor.top - h - 4)
    })
  }, [anchor, width])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      if (ref.current?.contains(t)) return
      // A popover opened from inside this one (e.g. option colours) is part of it.
      if (t.closest('.popover')) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
      style={{ ...pos, width }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body
  )
}
