// The local usage log. Raw events are kept for a while (2 years by default);
// before they are removed, they are summed into daily totals that are kept forever.

import type { DatabaseSync } from 'node:sqlite'
import type { Actor, EventType } from '@shared/types'
import { transaction } from './db'

const DAY = 24 * 60 * 60 * 1000

export interface LoggedEvent {
  id: number
  ts: number
  type: string
  pageId: string | null
  actor: Actor
  data: Record<string, unknown> | null
}

export class EventLog {
  /** When false, nothing is recorded (the "pause recording" setting). */
  enabled = true

  constructor(
    private db: DatabaseSync,
    private now: () => number
  ) {}

  log(
    type: EventType,
    pageId: string | null = null,
    data: Record<string, unknown> | null = null,
    actor: Actor = 'user'
  ): void {
    if (!this.enabled) return
    this.db
      .prepare('INSERT INTO events (ts, type, page_id, actor, data) VALUES (?, ?, ?, ?, ?)')
      .run(this.now(), type, pageId, actor, data ? JSON.stringify(data) : null)
  }

  recent(limit = 100): LoggedEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?')
      .all(limit) as {
      id: number
      ts: number
      type: string
      page_id: string | null
      actor: string
      data: string | null
    }[]
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      type: r.type,
      pageId: r.page_id,
      actor: r.actor as Actor,
      data: r.data ? (JSON.parse(r.data) as Record<string, unknown>) : null
    }))
  }

  /**
   * Sums raw events older than `keepDays` into daily totals, then deletes them.
   * Safe to run any number of times: an event is counted once, then it's gone.
   */
  compact(keepDays: number): number {
    const cutoff = this.now() - keepDays * DAY
    return transaction(this.db, () => {
      const old = this.db
        .prepare('SELECT ts, type, page_id, data FROM events WHERE ts < ?')
        .all(cutoff) as { ts: number; type: string; page_id: string | null; data: string | null }[]
      if (old.length === 0) return 0
      const totals = new Map<string, { day: string; type: string; page: string; count: number; ms: number }>()
      for (const e of old) {
        const day = localDay(e.ts)
        const page = e.page_id ?? ''
        const key = `${day}|${e.type}|${page}`
        const entry = totals.get(key) ?? { day, type: e.type, page, count: 0, ms: 0 }
        entry.count += 1
        entry.ms += msFrom(e.data)
        totals.set(key, entry)
      }
      const upsert = this.db.prepare(
        `INSERT INTO event_daily (day, type, page_id, count, total_ms) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (day, type, page_id) DO UPDATE SET
           count = count + excluded.count, total_ms = total_ms + excluded.total_ms`
      )
      for (const t of totals.values()) upsert.run(t.day, t.type, t.page, t.count, t.ms)
      this.db.prepare('DELETE FROM events WHERE ts < ?').run(cutoff)
      return old.length
    })
  }

  /** Deletes all recorded events and totals (the "clear statistics" setting). */
  clear(): void {
    transaction(this.db, () => {
      this.db.exec('DELETE FROM events')
      this.db.exec('DELETE FROM event_daily')
    })
  }
}

/** YYYY-MM-DD in the computer's own time zone. */
export function localDay(ts: number): string {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function msFrom(data: string | null): number {
  if (!data) return 0
  try {
    const ms = (JSON.parse(data) as { ms?: unknown }).ms
    return typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms) : 0
  } catch {
    return 0
  }
}
