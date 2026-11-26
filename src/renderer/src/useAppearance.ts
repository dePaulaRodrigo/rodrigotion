// Applies the theme and font to the whole window and returns the theme in use.
// "Follow the system" works because the main process tells Electron which
// theme is chosen, and prefers-color-scheme then reports light or dark.

import { useEffect, useState } from 'react'
import type { Appearance } from '@shared/types'

export function useAppearance(appearance: Appearance | null): 'light' | 'dark' {
  const [resolved, setResolved] = useState<'light' | 'dark'>('light')
  useEffect(() => {
    if (!appearance) return
    const root = document.documentElement
    root.dataset.font = appearance.font
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = appearance.theme === 'dark' || (appearance.theme === 'system' && media.matches)
      root.dataset.theme = dark ? 'dark' : 'light'
      setResolved(dark ? 'dark' : 'light')
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [appearance])
  return resolved
}
