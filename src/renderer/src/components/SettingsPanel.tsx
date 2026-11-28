// Settings: theme (light, dark, follow the system), the app font and Claude.

import { useEffect, type ReactNode } from 'react'
import { Monitor, Moon, Sun } from '../icons'
import type { Appearance, FontChoice, ThemeChoice } from '@shared/types'
import { ClaudeSettings } from './ClaudeSettings'
import { BrowserSettings } from './BrowserSettings'
import { UsageSettings } from './UsageSettings'
import { bridge } from '../bridge'

const THEMES: { value: ThemeChoice; label: string; sample: ReactNode }[] = [
  { value: 'system', label: 'Follow Ubuntu / Windows', sample: <Monitor size={22} strokeWidth={1.5} /> },
  { value: 'light', label: 'Light', sample: <Sun size={22} strokeWidth={1.5} /> },
  { value: 'dark', label: 'Dark', sample: <Moon size={22} strokeWidth={1.5} /> }
]

export const FONTS: { value: FontChoice; label: string; family: string }[] = [
  { value: 'roboto', label: 'Roboto', family: "'Roboto Variable', sans-serif" },
  { value: 'lexend', label: 'Lexend', family: "'Lexend Variable', sans-serif" },
  { value: 'serif', label: 'Serif (like Claude)', family: "'Source Serif 4 Variable', serif" },
  { value: 'system', label: 'System', family: 'system-ui, sans-serif' }
]

interface Props {
  appearance: Appearance
  onChange: (patch: Partial<Appearance>) => void
  onClose: () => void
  onOpenUsage: () => void
}

const showError = (m: string): void => bridge.error(m)

export function SettingsPanel({ appearance, onChange, onClose, onOpenUsage }: Props): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel settings-panel" role="dialog" aria-label="Settings">
        <h2>Settings</h2>

        <section className="settings-group">
          <h3>Theme</h3>
          <div className="choice-row">
            {THEMES.map((t) => (
              <button
                key={t.value}
                className={`choice${appearance.theme === t.value ? ' selected' : ''}`}
                onClick={() => onChange({ theme: t.value })}
              >
                <span className="choice-sample">{t.sample}</span>
                <span className="choice-label">{t.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="settings-group">
          <h3>Font</h3>
          <div className="choice-row">
            {FONTS.map((f) => (
              <button
                key={f.value}
                className={`choice${appearance.font === f.value ? ' selected' : ''}`}
                onClick={() => onChange({ font: f.value })}
              >
                <span className="choice-sample" style={{ fontFamily: f.family }}>
                  Ag Lição
                </span>
                <span className="choice-label">{f.label}</span>
              </button>
            ))}
          </div>
          <p className="settings-note">
            Claude's own font can't be shipped with other apps, so "Serif" uses Source Serif 4, the
            closest free match.
          </p>
        </section>

        <UsageSettings onOpenDashboard={onOpenUsage} onError={showError} />
        <BrowserSettings onError={showError} />
        <ClaudeSettings onError={showError} />
      </div>
    </div>
  )
}
