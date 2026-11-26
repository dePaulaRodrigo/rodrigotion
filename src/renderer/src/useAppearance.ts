// Applies the theme and font to the whole window. "Follow the system" works
// because the main process tells Electron which theme is chosen, and the
// window's prefers-color-scheme then reports light or dark accordingly.

import { useEffect } from 'react'
import type { Appearance } from '@shared/types'

export function useAppearance(appearance: Appearance | null): void {
  useEffect(() => {
    if (!appearance) return
    const root = document.documentElement
    root.dataset.font = appearance.font
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = appearance.theme === 'dark' || (appearance.theme === 'system' && media.matches)
      root.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [appearance])
}
