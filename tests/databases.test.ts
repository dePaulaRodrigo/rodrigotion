import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '@core/workspace'

let dir: string
let clock: number
let ws: Workspace

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rodrigotion-db-'))
  clock = new Date(2026, 10, 26, 9, 0, 0).getTime()
  ws = Workspace.open(dir, { now: () => clock++ })
})
afterEach(() => {
  ws.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('databases', () => {
  it('creates a full-page database with rows that stay out of the sidebar', () => {
    const d = ws.createDatabase(null, false, 'Conversation Classes')
    const page = ws.getPage(d.pageId)!
    expect(page.kind).toBe('database')
    ws.createRow(d.id, { title: 'Food' })
    ws.createRow(d.id, { title: 'Travel' })
    expect(ws.listTree().map((p) => p.title)).toEqual(['Conversation Classes'])
    const q = ws.queryDatabase(d.id)
    expect(q.database.title).toBe('Conversation Classes')
    expect(q.rows.map((r) => r.title)).toEqual(['Food', 'Travel'])
  })

  it('validates values by property type', () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    const level = ws.addProperty(d.id, 'select', 'Level')
    const a2 = ws.addOption(d.id, level.id, 'A2')
    expect(ws.addOption(d.id, level.id, 'a2').id).toBe(a2.id) // same name, same choice
    const n = ws.addProperty(d.id, 'number', 'Minutes')
    const row = ws.createRow(d.id, { title: 'Food' })
    ws.setRowProp(row.id, level.id, a2.id)
    ws.setRowProp(row.id, n.id, 45)
    expect(() => ws.setRowProp(row.id, level.id, 'nope')).toThrow()
    expect(() => ws.setRowProp(row.id, n.id, 'forty')).toThrow()
    expect(ws.getPage(row.id)!.props).toEqual({ [level.id]: a2.id, [n.id]: 45 })
  })

  it('filters (AND) and sorts on several levels', () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    const level = ws.addProperty(d.id, 'select', 'Level')
    const a2 = ws.addOption(d.id, level.id, 'A2')
    const b1 = ws.addOption(d.id, level.id, 'B1')
    const tags = ws.addProperty(d.id, 'multiSelect', 'Subject')
    const grammar = ws.addOption(d.id, tags.id, 'Grammar')
    const make = (title: string, lvl: string, t: string[]): void => {
      const r = ws.createRow(d.id, { title })
      ws.setRowProp(r.id, level.id, lvl)
      ws.setRowProp(r.id, tags.id, t)
    }
    make('Zoo', a2.id, [grammar.id])
    make('Airport', b1.id, [])
    make('Bakery', a2.id, [])
    make('Cinema', a2.id, [grammar.id])
    const view = ws.queryDatabase(d.id).view
    ws.updateDatabase(d.id, {
      views: [
        {
          ...view,
          filters: [{ propertyId: level.id, op: 'is', value: a2.id }],
          sorts: [
            { propertyId: tags.id, direction: 'asc' },
            { propertyId: 'title', direction: 'asc' }
          ]
        }
      ]
    })
    expect(ws.queryDatabase(d.id).rows.map((r) => r.title)).toEqual(['Cinema', 'Zoo', 'Bakery'])
    ws.updateDatabase(d.id, { views: [{ ...view, filters: [{ propertyId: 'title', op: 'contains', value: 'airp' }] }] })
    expect(ws.queryDatabase(d.id).rows.map((r) => r.title)).toEqual(['Airport'])
  })

  it('calculates Progress as the share of ticked checkboxes', () => {
    const d = ws.createDatabase(null, false, 'Monthly classes')
    const boxes = ['1/4', '2/4', '3/4', '4/4'].map((n) => ws.addProperty(d.id, 'checkbox', n))
    const progress = ws.addProperty(d.id, 'calculation', 'Progress', { calculation: 'checkedShare' })
    const row = ws.createRow(d.id, { title: 'November' })
    ws.setRowProp(row.id, boxes[0].id, true)
    ws.setRowProp(row.id, boxes[2].id, true)
    expect(ws.queryDatabase(d.id).rows[0].computed[progress.id]).toBe(0.5)
  })

  it('keeps two-way relations in step', () => {
    const lessons = ws.createDatabase(null, false, 'Lessons')
    const students = ws.createDatabase(null, false, 'Students')
    const rel = ws.addProperty(lessons.id, 'relation', 'Students', { relationDatabaseId: students.id })
    const back = ws.databases.get(students.id).properties.find((p) => p.type === 'relation')!
    expect(back.name).toBe('Lessons')
    const caio = ws.createRow(students.id, { title: 'Caio' })
    const ana = ws.createRow(students.id, { title: 'Ana' })
    const food = ws.createRow(lessons.id, { title: 'Food' })
    ws.setRowProp(food.id, rel.id, [caio.id, ana.id])
    expect(ws.getPage(caio.id)!.props[back.id]).toEqual([food.id])
    ws.setRowProp(food.id, rel.id, [ana.id])
    expect(ws.getPage(caio.id)!.props[back.id]).toEqual([])
    expect(ws.getPage(ana.id)!.props[back.id]).toEqual([food.id])
    // Only rows of the linked database are accepted.
    expect(() => ws.setRowProp(food.id, rel.id, [food.id])).toThrow()
  })

  it('makes rows from a template, with fresh copies of its inline databases', () => {
    const students = ws.createDatabase(null, false, 'Students')
    const template = ws.createTemplate(students.id)
    ws.updatePage(template.id, { title: 'New student', icon: '🎓' })
    const checklist = ws.createDatabase(template.id, true, 'Monthly checklist')
    ws.addProperty(checklist.id, 'checkbox', '1/4')
    ws.savePageContent(
      template.id,
      JSON.stringify([
        { type: 'heading', content: [{ type: 'text', text: 'Classes', styles: {} }], children: [] },
        { type: 'database', props: { databaseId: checklist.id }, children: [] }
      ])
    )
    // Templates are not rows.
    expect(ws.queryDatabase(students.id).rows).toEqual([])
    expect(ws.queryDatabase(students.id).templates.map((t) => t.title)).toEqual(['New student'])

    const caio = ws.createRow(students.id, { title: 'Caio', templateId: template.id })
    expect(caio.icon).toBe('🎓')
    const block = (JSON.parse(caio.content!) as { type: string; props?: { databaseId: string } }[]).find((b) => b.type === 'database')!
    expect(block.props!.databaseId).not.toBe(checklist.id)
    const copy = ws.databases.get(block.props!.databaseId)
    expect(copy.pageId).toBe(caio.id)
    expect(copy.properties.map((p) => p.name)).toEqual(['Name', '1/4'])
    expect(ws.queryDatabase(copy.id).rows).toEqual([])
  })

  it('records property changes in history and restores them', () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    const done = ws.addProperty(d.id, 'checkbox', 'Done')
    const row = ws.createRow(d.id, { title: 'Food' })
    ws.setRowProp(row.id, done.id, true)
    ws.endEditingSession(row.id)
    const first = ws.listHistory(row.id)[0]
    ws.setRowProp(row.id, done.id, false)
    ws.endEditingSession(row.id)
    ws.restoreHistory(first.id)
    expect(ws.getPage(row.id)!.props[done.id]).toBe(true)
  })

  it('changes property types keeping what it can', () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    const topic = ws.addProperty(d.id, 'text', 'Topic')
    const r1 = ws.createRow(d.id, { title: 'a' })
    ws.setRowProp(r1.id, topic.id, 'Food')
    const r2 = ws.createRow(d.id, { title: 'b' })
    ws.setRowProp(r2.id, topic.id, 'food')
    const p = ws.updateProperty(d.id, topic.id, { type: 'select' })
    expect(p.options!.map((o) => o.name)).toEqual(['Food'])
    expect(ws.getPage(r1.id)!.props[topic.id]).toBe(ws.getPage(r2.id)!.props[topic.id])
  })

  it('trashing a database page takes its rows along', () => {
    const d = ws.createDatabase(null, false, 'Lessons')
    const row = ws.createRow(d.id, { title: 'Food' })
    ws.trashPage(d.pageId)
    expect(ws.getPage(row.id)!.trashedAt).not.toBeNull()
    ws.restorePage(d.pageId)
    expect(ws.queryDatabase(d.id).rows.map((r) => r.title)).toEqual(['Food'])
  })
})
