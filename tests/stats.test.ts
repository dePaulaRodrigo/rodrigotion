import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '@core/workspace'
import { statsText } from '@core/stats'

const DAY = 24 * 60 * 60 * 1000
const MIN = 60 * 1000

let dir: string
let clock: number
let ws: Workspace

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rodrigotion-stats-'))
  clock = new Date(2026, 10, 25, 15, 0, 0).getTime() // 25 Nov 2026, 15:00
  ws = Workspace.open(dir, { now: () => clock })
})

afterEach(() => {
  ws.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('usage statistics', () => {
  it('adds up time, pages and days, and ranks pages by time', () => {
    const lesson = ws.createPage(null, 'Lesson 1')
    const notes = ws.createPage(null, 'Notes')
    ws.logEvent('page_open', lesson.id)
    ws.logEvent('page_time', lesson.id, { ms: 40 * MIN })
    ws.logEvent('presentation', lesson.id)
    ws.savePageContent(lesson.id, '[]')
    clock -= 2 * DAY
    ws.logEvent('page_open', notes.id)
    ws.logEvent('page_open', notes.id)
    ws.logEvent('page_time', notes.id, { ms: 10 * MIN })
    clock += 2 * DAY

    const s = ws.usageStats(7)
    expect(s.periodDays).toBe(7)
    expect(s.totals.timeOnPagesMs).toBe(50 * MIN)
    expect(s.totals.daysUsed).toBe(2)
    expect(s.totals.pagesOpened).toBe(3)
    expect(s.totals.pagesEdited).toBe(1)
    expect(s.totals.pagesCreated).toBe(2)
    expect(s.totals.presentations).toBe(1)
    expect(s.unit).toBe('day')
    expect(s.buckets).toHaveLength(7)
    expect(s.buckets.at(-1)!.ms).toBe(40 * MIN)
    expect(s.buckets.at(-3)!.ms).toBe(10 * MIN)
    expect(s.byHour[15]).toBe(50 * MIN)
    expect(s.topPages.map((p) => [p.title, p.opens])).toEqual([
      ['Lesson 1', 1],
      ['Notes', 2]
    ])
    expect(statsText(s)).toContain('50 min over 2 day(s)')
  })

  it('counts old days from the daily totals and compares with the period before', () => {
    const page = ws.createPage(null, 'Old lesson')
    clock -= 40 * DAY
    ws.logEvent('page_time', page.id, { ms: 30 * MIN }) // 40 days ago
    clock += 40 * DAY
    ws.logEvent('page_time', page.id, { ms: 5 * MIN }) // today
    ws.events.compact(10) // anything older than 10 days becomes a daily total

    const month = ws.usageStats(30)
    expect(month.totals.timeOnPagesMs).toBe(5 * MIN)
    expect(month.previous!.timeOnPagesMs).toBe(30 * MIN)

    const quarter = ws.usageStats(90)
    expect(quarter.totals.timeOnPagesMs).toBe(35 * MIN)
    expect(quarter.byHour.reduce((a, b) => a + b, 0)).toBe(5 * MIN) // hours only from detailed events

    const all = ws.usageStats(0)
    expect(all.previous).toBeNull()
    expect(all.totals.timeOnPagesMs).toBe(35 * MIN)
    expect(all.buckets.reduce((a, b) => a + b.ms, 0)).toBe(35 * MIN)
    expect(all.recordingSince).not.toBeNull()

    const year = ws.usageStats(365)
    expect(year.unit).toBe('week')
    expect(year.buckets.reduce((a, b) => a + b.ms, 0)).toBe(35 * MIN)
  })

  it('pauses and clears the log', () => {
    ws.setStatsRecording(false)
    ws.logEvent('page_open', null)
    expect(ws.usageStats(7).totals.pagesOpened).toBe(0)
    expect(ws.usageStats(7).recording).toBe(false)
    ws.setStatsRecording(true)
    ws.logEvent('page_open', null)
    expect(ws.usageStats(7).totals.pagesOpened).toBe(1)
    ws.clearStats()
    expect(ws.usageStats(0).recordingSince).toBeNull()
  })

  it('keeps cover pictures and their position', () => {
    const page = ws.createPage(null, 'With cover')
    ws.updatePage(page.id, { cover: 'rodrigotion-file://file/a.jpg', coverY: 30, icon: 'rodrigotion-file://file/i.png' })
    expect(ws.getPage(page.id)).toMatchObject({ cover: 'rodrigotion-file://file/a.jpg', coverY: 30, icon: 'rodrigotion-file://file/i.png' })
    ws.updatePage(page.id, { coverY: 140 })
    expect(ws.getPage(page.id)!.coverY).toBe(100)
    ws.updatePage(page.id, { cover: null })
    expect(ws.getPage(page.id)!.cover).toBeNull()
  })
})
