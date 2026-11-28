// Usage statistics for the dashboard (Settings → Usage) and for Claude's
// get_usage_stats tool. Everything comes from the local usage log: detailed
// events for the recent past, daily totals for older days (see events.ts).

import type { DatabaseSync } from 'node:sqlite'
import type { UsageStats, UsageTotals } from '@shared/types'
import { localDay } from './events'

const DAY = 24 * 60 * 60 * 1000

/** One counted thing: a detailed event, or a daily total of them. */
interface Item {
  ts: number
  day: string
  type: string
  pageId: string
  count: number
  ms: number
  /** Hour of the day; only detailed events know it. */
  hour: number | null
}

function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function dayStart(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

function read(db: DatabaseSync, from: number, to: number): Item[] {
  const items: Item[] = []
  const raw = db
    .prepare('SELECT ts, type, page_id, data FROM events WHERE ts >= ? AND ts < ?')
    .all(from, to) as { ts: number; type: string; page_id: string | null; data: string | null }[]
  for (const r of raw) {
    let ms = 0
    if (r.data) {
      try {
        const v = (JSON.parse(r.data) as { ms?: unknown }).ms
        if (typeof v === 'number' && Number.isFinite(v)) ms = v
      } catch {
        // not JSON: no time
      }
    }
    items.push({ ts: r.ts, day: localDay(r.ts), type: r.type, pageId: r.page_id ?? '', count: 1, ms, hour: new Date(r.ts).getHours() })
  }
  const daily = db
    .prepare('SELECT day, type, page_id, count, total_ms FROM event_daily WHERE day >= ? AND day <= ?')
    .all(localDay(from), localDay(to - 1)) as { day: string; type: string; page_id: string; count: number; total_ms: number }[]
  for (const r of daily) {
    const ts = dayStart(r.day)
    if (ts < startOfDay(from) || ts >= to) continue
    items.push({ ts, day: r.day, type: r.type, pageId: r.page_id, count: r.count, ms: r.total_ms, hour: null })
  }
  return items
}

/** Things that count as using the app (not the app's own bookkeeping). */
const ACTIVITY = new Set(['page_open', 'page_time', 'page_edit', 'page_create', 'search', 'quick_find', 'presentation', 'pdf_export', 'page_import', 'file_upload', 'row_create', 'row_edit', 'database_edit'])

function totalsOf(items: Item[]): UsageTotals {
  const sum = (type: string): number => items.filter((i) => i.type === type).reduce((n, i) => n + i.count, 0)
  return {
    timeOnPagesMs: Math.round(items.filter((i) => i.type === 'page_time').reduce((n, i) => n + i.ms, 0)),
    daysUsed: new Set(items.filter((i) => ACTIVITY.has(i.type)).map((i) => i.day)).size,
    pagesOpened: sum('page_open'),
    pagesEdited: new Set(items.filter((i) => (i.type === 'page_edit' || i.type === 'row_edit') && i.pageId).map((i) => i.pageId)).size,
    pagesCreated: sum('page_create'),
    presentations: sum('presentation'),
    pdfExports: sum('pdf_export'),
    imports: sum('page_import'),
    searches: sum('search') + sum('quick_find'),
    picturesAdded: sum('file_upload') + sum('image_crop'),
    claudeActions: sum('claude_tool')
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function usageStats(
  db: DatabaseSync,
  now: number,
  periodDays: number,
  titles: (id: string) => { title: string; icon: string | null } | null,
  recording: boolean
): UsageStats {
  const firstRaw = (db.prepare('SELECT MIN(ts) AS t FROM events').get() as { t: number | null }).t
  const firstDay = (db.prepare('SELECT MIN(day) AS d FROM event_daily').get() as { d: string | null }).d
  const recordingSince = [firstRaw, firstDay ? dayStart(firstDay) : null].filter((t): t is number => t !== null).reduce<number | null>((a, b) => (a === null ? b : Math.min(a, b)), null)

  const to = startOfDay(now) + DAY // through the end of today
  const days = periodDays > 0 ? Math.round(periodDays) : Math.max(1, Math.ceil((to - (recordingSince ?? now)) / DAY))
  const from = periodDays > 0 ? to - days * DAY : startOfDay(recordingSince ?? now)
  const items = read(db, from, to)

  // The bars.
  const unit: UsageStats['unit'] = periodDays === 0 && days > 400 ? 'month' : days > 100 ? 'week' : 'day'
  const buckets: UsageStats['buckets'] = []
  if (unit === 'month') {
    const d = new Date(from)
    d.setDate(1)
    while (d.getTime() < to) {
      buckets.push({ start: d.getTime(), label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, ms: 0, edits: 0 })
      d.setMonth(d.getMonth() + 1)
    }
  } else {
    const step = unit === 'week' ? 7 : 1
    for (let t = from; t < to; ) {
      const d = new Date(t)
      buckets.push({ start: t, label: `${d.getDate()} ${MONTHS[d.getMonth()]}`, ms: 0, edits: 0 })
      d.setDate(d.getDate() + step) // calendar days, so clock changes don't drift
      t = d.getTime()
    }
  }
  const bucketOf = (ts: number): number => {
    let lo = 0
    let hi = buckets.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (buckets[mid].start <= ts) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const byHour = new Array<number>(24).fill(0)
  const perPage = new Map<string, { ms: number; opens: number }>()
  for (const i of items) {
    if (buckets.length && i.ts >= buckets[0].start) {
      const b = buckets[bucketOf(i.ts)]
      if (i.type === 'page_time') b.ms += i.ms
      if (i.type === 'page_edit' || i.type === 'row_edit') b.edits += i.count
    }
    if (i.type === 'page_time' && i.hour !== null) byHour[i.hour] += i.ms
    if (i.pageId && (i.type === 'page_time' || i.type === 'page_open')) {
      const p = perPage.get(i.pageId) ?? { ms: 0, opens: 0 }
      if (i.type === 'page_time') p.ms += i.ms
      else p.opens += i.count
      perPage.set(i.pageId, p)
    }
  }

  const topPages = [...perPage.entries()]
    .sort((a, b) => b[1].ms - a[1].ms || b[1].opens - a[1].opens)
    .slice(0, 10)
    .map(([id, v]) => {
      const t = titles(id)
      return { id, title: t?.title ?? '', icon: t?.icon ?? null, ms: Math.round(v.ms), opens: v.opens, deleted: !t }
    })

  return {
    periodDays: periodDays > 0 ? days : 0,
    from,
    to,
    totals: totalsOf(items),
    previous: periodDays > 0 ? totalsOf(read(db, from - days * DAY, from)) : null,
    unit,
    buckets: buckets.map((b) => ({ ...b, ms: Math.round(b.ms) })),
    byHour: byHour.map(Math.round),
    topPages,
    recordingSince,
    recording
  }
}

/** The statistics as short text (for Claude). */
export function statsText(s: UsageStats): string {
  const t = s.totals
  const span = s.periodDays ? `the last ${s.periodDays} days` : 'everything recorded'
  const lines = [
    `Usage over ${span}${s.recording ? '' : ' (recording is paused)'}:`,
    `- time on pages: ${duration(t.timeOnPagesMs)} over ${t.daysUsed} day(s)`,
    `- pages opened ${t.pagesOpened}, edited ${t.pagesEdited}, created ${t.pagesCreated}`,
    `- presentations ${t.presentations}, PDFs exported ${t.pdfExports}, imports ${t.imports}, searches ${t.searches}, pictures added ${t.picturesAdded}`,
    `- actions by Claude: ${t.claudeActions}`
  ]
  if (s.previous) lines.push(`Period before: ${duration(s.previous.timeOnPagesMs)} on pages over ${s.previous.daysUsed} day(s), ${s.previous.pagesEdited} pages edited.`)
  if (s.topPages.length) {
    lines.push('Most-used pages (time on screen, times opened):')
    for (const p of s.topPages) lines.push(`- ${p.deleted ? '(deleted page)' : p.title || 'Untitled'}  id:${p.id}  ${duration(p.ms)}, opened ${p.opens}×`)
  }
  const busiest = s.byHour.map((ms, h) => ({ ms, h })).sort((a, b) => b.ms - a.ms).filter((x) => x.ms > 0).slice(0, 3)
  if (busiest.length) lines.push(`Busiest hours: ${busiest.map((b) => `${b.h}:00`).join(', ')}`)
  return lines.join('\n')
}

export function duration(ms: number): string {
  const min = Math.round(ms / 60000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return `${h} h ${String(min % 60).padStart(2, '0')} min`
}
