// Settings → Usage: what the local usage log says about how Rodrigotion is
// used. Nothing here leaves the computer.

import { useEffect, useState } from 'react'
import type { UsageStats, UsageTotals } from '@shared/types'
import { api, errorMessage } from '../api'
import { PageIcon } from '../icons'
import { displayTitle } from '../tree'

const PERIODS: { days: number; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '3 months' },
  { days: 365, label: '1 year' },
  { days: 0, label: 'Everything' }
]

export function duration(ms: number): string {
  if (ms > 0 && ms < 30000) return 'under 1 min'
  const min = Math.round(ms / 60000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
}

const dateText = (ts: number): string => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

interface Props {
  onOpen: (pageId: string) => void
  onClose: () => void
}

export function UsageDashboard({ onOpen, onClose }: Props): React.JSX.Element {
  const [days, setDays] = useState(30)
  const [stats, setStats] = useState<UsageStats | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.usageStats(days).then(
      (s) => live && setStats(s),
      (e) => live && setError(errorMessage(e))
    )
    return () => {
      live = false
    }
  }, [days])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const s = stats
  const t = s?.totals
  const empty = !!t && t.timeOnPagesMs === 0 && t.pagesOpened === 0 && t.pagesCreated === 0
  const periodText = days ? PERIODS.find((p) => p.days === days)!.label : 'everything'
  const unitText = s ? { day: 'day', week: 'week', month: 'month' }[s.unit] : 'day'

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel usage-panel" role="dialog" aria-label="Usage">
        <div className="usage-head">
          <h2>Usage</h2>
          <div className="usage-periods" role="group" aria-label="Period">
            {PERIODS.map((p) => (
              <button key={p.days} className={`usage-period${p.days === days ? ' selected' : ''}`} aria-pressed={p.days === days} onClick={() => setDays(p.days)}>
                {p.label}
              </button>
            ))}
          </div>
          <button className="ghost-button" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="settings-note usage-note">
          Recorded on this computer only
          {s?.recordingSince ? `, since ${dateText(s.recordingSince)}` : ''}.
          {s && !s.recording && <strong> Recording is paused (Settings → Usage).</strong>}
        </p>

        {error && <p className="usage-empty">{error}</p>}
        {!s && !error && <p className="usage-empty">Adding up…</p>}
        {s && t && (
          <>
            <div className="usage-tiles">
              <Tile label="Time on pages" value={duration(t.timeOnPagesMs)} now={t.timeOnPagesMs} before={s.previous?.timeOnPagesMs} periodText={periodText} />
              <Tile label="Days used" value={String(t.daysUsed)} now={t.daysUsed} before={s.previous?.daysUsed} periodText={periodText} />
              <Tile label="Pages opened" value={String(t.pagesOpened)} now={t.pagesOpened} before={s.previous?.pagesOpened} periodText={periodText} />
              <Tile label="Pages edited" value={String(t.pagesEdited)} now={t.pagesEdited} before={s.previous?.pagesEdited} periodText={periodText} />
              <SmallTiles totals={t} />
            </div>

            {empty ? (
              <p className="usage-empty">Nothing recorded in this period yet.</p>
            ) : (
              <>
                <section className="usage-section">
                  <h3>Time on pages, per {unitText}</h3>
                  <Bars
                    label={`Time on pages per ${unitText}`}
                    bars={s.buckets.map((b) => ({ label: b.label, value: b.ms, detail: `${duration(b.ms)}${b.edits ? ` · edited ${b.edits}×` : ''}` }))}
                    format={duration}
                  />
                </section>

                <section className="usage-section">
                  <h3>When you use it</h3>
                  {s.byHour.some((v) => v > 0) ? (
                    <Bars
                      label="Time on pages by hour of the day"
                      bars={s.byHour.map((ms, h) => ({ label: `${h}h`, value: ms, detail: `${h}:00–${h + 1}:00 · ${duration(ms)}` }))}
                      format={duration}
                      everyLabel={3}
                    />
                  ) : (
                    <p className="settings-note">
                      {t.timeOnPagesMs > 0 ? 'Hours of the day are kept only for the recent past (older days are kept as daily totals).' : 'No time on pages recorded in this period yet.'}
                    </p>
                  )}
                </section>

                <section className="usage-section">
                  <h3>Most-used pages</h3>
                  {s.topPages.length === 0 ? (
                    <p className="settings-note">No pages opened in this period.</p>
                  ) : (
                    <table className="usage-table">
                      <thead>
                        <tr>
                          <th>Page</th>
                          <th className="num">Time on screen</th>
                          <th className="num">Opened</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.topPages.map((p) => (
                          <tr key={p.id}>
                            <td>
                              {p.deleted ? (
                                <span className="usage-deleted">(deleted page)</span>
                              ) : (
                                <button
                                  className="usage-page"
                                  onClick={() => {
                                    onClose()
                                    onOpen(p.id)
                                  }}
                                >
                                  <PageIcon icon={p.icon} size={16} /> {displayTitle(p.title)}
                                </button>
                              )}
                            </td>
                            <td className="num">{duration(p.ms)}</td>
                            <td className="num">{p.opens}×</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function Tile({ label, value, now, before, periodText }: { label: string; value: string; now: number; before?: number; periodText: string }): React.JSX.Element {
  let change: string | null = null
  if (before !== undefined) {
    if (before === 0) change = now > 0 ? `new vs the ${periodText} before` : null
    else {
      const pct = Math.round(((now - before) / before) * 100)
      change = pct === 0 ? `same as the ${periodText} before` : `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}% vs the ${periodText} before`
    }
  }
  return (
    <div className="usage-tile">
      <div className="usage-tile-label">{label}</div>
      <div className="usage-tile-value">{value}</div>
      {change && <div className="usage-tile-change">{change}</div>}
    </div>
  )
}

function SmallTiles({ totals: t }: { totals: UsageTotals }): React.JSX.Element {
  const items: [string, number][] = [
    ['New pages', t.pagesCreated],
    ['Presentations', t.presentations],
    ['PDFs exported', t.pdfExports],
    ['Pictures added', t.picturesAdded],
    ['Imports', t.imports],
    ['Searches', t.searches],
    ['Done by Claude', t.claudeActions]
  ]
  return (
    <div className="usage-small">
      {items.map(([label, n]) => (
        <div key={label} className="usage-small-item">
          <span className="usage-small-value">{n}</span> {label}
        </div>
      ))}
    </div>
  )
}

interface Bar {
  label: string
  value: number
  detail: string
}

/** One series of bars (the app's blue), with a tooltip and the numbers as a table. */
function Bars({ bars, format, label, everyLabel }: { bars: Bar[]; format: (v: number) => string; label: string; everyLabel?: number }): React.JSX.Element {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(...bars.map((b) => b.value), 1)
  // A round top for the scale, so the gridlines read easily.
  const step = niceStep(max / 2)
  const top = Math.max(step * 2, step * Math.ceil(max / step))
  const every = everyLabel ?? Math.max(1, Math.ceil(bars.length / 8))
  return (
    <div className="bars">
      <div className="bars-plot" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        <div className="bars-grid">
          <span style={{ bottom: '100%' }}>{format(top)}</span>
          <span style={{ bottom: '50%' }}>{format(top / 2)}</span>
        </div>
        <div className="bars-row">
          {bars.map((b, i) => (
            <div key={i} className={`bar-slot${hover === i ? ' hover' : ''}`} onMouseEnter={() => setHover(i)}>
              <div className="bar" style={{ height: b.value > 0 ? `max(2px, ${(b.value / top) * 100}%)` : 0 }} />
              {hover === i && (
                <div className={`bar-tip${i > bars.length * 0.66 ? ' left' : ''}`}>
                  <strong>{b.label}</strong> {b.detail}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="bars-labels" aria-hidden>
        {bars.map((b, i) => (
          <span key={i}>{i % every === 0 ? b.label : ''}</span>
        ))}
      </div>
      <details className="bars-table">
        <summary>Show the numbers</summary>
        <table className="usage-table">
          <tbody>
            {bars.map((b, i) => (
              <tr key={i}>
                <td>{b.label}</td>
                <td className="num">{b.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

/** A step of 1, 2 or 5 × a power of ten, in minutes when the values are times. */
function niceStep(v: number): number {
  const MIN = 60000
  const inMin = v / MIN
  const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 1200, 3000, 6000]
  const m = candidates.find((c) => c >= inMin) ?? Math.ceil(inMin / 6000) * 6000
  return m * MIN
}
