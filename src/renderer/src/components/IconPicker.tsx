// Picks an emoji icon for a page. Image icons come with phase 2 (file storage).

import { useEffect, useRef, useState } from 'react'

const EMOJIS = [
  '📄', '📝', '📚', '📖', '📓', '📒', '🗂️', '📁', '📌', '📎',
  '✏️', '🖊️', '🧠', '💡', '🎯', '✅', '☑️', '⭐', '🔥', '✨',
  '🎓', '🏫', '🧑‍🏫', '👨‍🎓', '👩‍🎓', '🗣️', '💬', '🌎', '🇬🇧', '🇺🇸',
  '🇧🇷', '🎧', '🎤', '🎬', '📷', '🎵', '🎸', '🎮', '⚔️', '🏋️',
  '🍳', '☕', '✈️', '🏠', '💼', '💰', '₿', '📈', '🗓️', '⏰',
  '⛪', '✝️', '📿', '🕊️', '🙏', '❤️', '👶', '🌱', '🧩', '🔧'
]

interface Props {
  x: number
  y: number
  onPick: (icon: string | null) => void
  onClose: () => void
}

export function IconPicker({ x, y, onPick, onClose }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [custom, setCustom] = useState('')

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const pick = (icon: string | null): void => {
    onPick(icon)
    onClose()
  }

  return (
    <div className="icon-picker" ref={ref} style={{ left: x, top: y }}>
      <div className="icon-picker-head">
        <span>Icon</span>
        <button className="link-button" onClick={() => pick(null)}>
          Remove
        </button>
      </div>
      <div className="icon-grid">
        {EMOJIS.map((e) => (
          <button key={e} className="icon-cell" onClick={() => pick(e)}>
            {e}
          </button>
        ))}
      </div>
      <form
        className="icon-custom"
        onSubmit={(e) => {
          e.preventDefault()
          const value = [...custom.trim()].slice(0, 8).join('')
          if (value) pick(value)
        }}
      >
        <input
          placeholder="Or paste any emoji, then Enter"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
        />
      </form>
    </div>
  )
}
