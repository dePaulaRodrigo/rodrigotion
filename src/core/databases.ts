// Databases: a list of pages (rows) that share properties (columns), shown
// through saved views (table or gallery) with their own filters and sorts.
//
// A database row is an ordinary page with database_id set and its property
// values in pages.props, so every row opens as a full page, has history, goes
// to the trash, and is found by search like any other page.
// A full-page database has its own page (kind = 'database'); an inline one
// lives in a block of another page and belongs to that page.
// Templates are pages too (is_template = 1), edited like any page; making a row
// from one copies its title, icon, body and values, and gives the new row its
// own empty copy of any databases inside the template.

import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type {
  CalculationKind,
  Database,
  DatabaseQuery,
  DatabaseRow,
  DatabaseSummary,
  DatabaseViewDef,
  FilterOp,
  OptionColor,
  Page,
  PropertyDef,
  PropertyType,
  PropertyValue,
  SelectOption,
  ViewFilter
} from '@shared/types'
import { fold } from './content'
import type { PageStore } from './pages'
import { transaction } from './db'

const COLORS: OptionColor[] = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']
const shortId = (): string => randomUUID().slice(0, 8)

interface DbRow {
  id: string
  page_id: string
  inline: number
  title: string
  properties: string
  views: string
  default_template_id: string | null
  created_at: number
  updated_at: number
}

function toDatabase(r: DbRow): Database {
  return {
    id: r.id,
    pageId: r.page_id,
    inline: r.inline === 1,
    title: r.title,
    properties: JSON.parse(r.properties) as PropertyDef[],
    views: JSON.parse(r.views) as DatabaseViewDef[],
    defaultTemplateId: r.default_template_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

export function newView(name: string, type: 'table' | 'gallery', visible: string[]): DatabaseViewDef {
  return { id: shortId(), name, type, filters: [], sorts: [], visible, widths: {}, cardPreview: type === 'gallery' }
}

export function defaultStatusOptions(): SelectOption[] {
  return [
    { id: shortId(), name: 'Not started', color: 'gray' },
    { id: shortId(), name: 'In progress', color: 'blue' },
    { id: shortId(), name: 'Done', color: 'green' }
  ]
}

export class DatabaseStore {
  constructor(
    private db: DatabaseSync,
    private pages: PageStore,
    private now: () => number
  ) {}

  // ---- databases ------------------------------------------------------------

  /**
   * A full-page database gets its own page inside `parentId` (null = top level);
   * an inline one belongs to the page `parentId` and is shown by a block there.
   */
  create(parentId: string | null, inline: boolean, title = ''): Database {
    return transaction(this.db, () => {
      let pageId: string
      if (inline) {
        if (!parentId) throw new Error('An inline database needs a page to sit in.')
        pageId = parentId
      } else {
        pageId = this.pages.create(parentId, title, { kind: 'database' }).id
      }
      const id = randomUUID()
      const t = this.now()
      const properties: PropertyDef[] = [{ id: 'title', name: 'Name', type: 'title' }]
      const views = [newView('Table', 'table', ['title'])]
      this.db
        .prepare(
          `INSERT INTO databases (id, page_id, inline, title, properties, views, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, pageId, inline ? 1 : 0, title, JSON.stringify(properties), JSON.stringify(views), t, t)
      return this.get(id)
    })
  }

  get(id: string): Database {
    const row = this.db.prepare('SELECT * FROM databases WHERE id = ?').get(id) as unknown as DbRow | undefined
    if (!row) throw new Error('Database not found.')
    return toDatabase(row)
  }

  find(id: string): Database | null {
    const row = this.db.prepare('SELECT * FROM databases WHERE id = ?').get(id) as unknown as DbRow | undefined
    return row ? toDatabase(row) : null
  }

  /** The database shown by a full-page database page. */
  forPage(pageId: string): Database | null {
    const row = this.db
      .prepare('SELECT * FROM databases WHERE page_id = ? AND inline = 0')
      .get(pageId) as unknown as DbRow | undefined
    return row ? toDatabase(row) : null
  }

  /** Databases whose page is not in the trash, for relation pickers. */
  list(): DatabaseSummary[] {
    const rows = this.db
      .prepare(
        `SELECT d.id, d.title, d.page_id, d.inline, p.title AS page_title FROM databases d
         JOIN pages p ON p.id = d.page_id WHERE p.trashed_at IS NULL ORDER BY d.title`
      )
      .all() as { id: string; title: string; page_id: string; inline: number; page_title: string }[]
    return rows.map((r) => ({
      id: r.id,
      // A full-page database's name is its page's title.
      title: (r.inline ? r.title : r.page_title) || 'Untitled database',
      pageId: r.page_id,
      inline: r.inline === 1
    }))
  }

  private save(d: Database): Database {
    this.db
      .prepare(
        `UPDATE databases SET title = ?, properties = ?, views = ?, default_template_id = ?, updated_at = ? WHERE id = ?`
      )
      .run(d.title, JSON.stringify(d.properties), JSON.stringify(d.views), d.defaultTemplateId, this.now(), d.id)
    return this.get(d.id)
  }

  update(id: string, patch: { title?: string; views?: DatabaseViewDef[]; defaultTemplateId?: string | null }): Database {
    const d = this.get(id)
    if (patch.title !== undefined) d.title = patch.title.replace(/[\r\n]+/g, ' ').slice(0, 500)
    if (patch.views !== undefined) {
      if (patch.views.length === 0) throw new Error('A database needs at least one view.')
      const ids = new Set(d.properties.map((p) => p.id))
      d.views = patch.views.map((v) => ({
        ...v,
        visible: v.visible.filter((p) => ids.has(p)),
        filters: v.filters.filter((f) => ids.has(f.propertyId)),
        sorts: v.sorts.filter((s) => ids.has(s.propertyId))
      }))
    }
    if (patch.defaultTemplateId !== undefined) d.defaultTemplateId = patch.defaultTemplateId
    return this.save(d)
  }

  // ---- properties -----------------------------------------------------------

  addProperty(
    id: string,
    type: PropertyType,
    name: string,
    extra: { relationDatabaseId?: string; twoWay?: boolean; calculation?: CalculationKind } = {}
  ): PropertyDef {
    if (type === 'title') throw new Error('A database has exactly one title property.')
    return transaction(this.db, () => {
      const d = this.get(id)
      const prop: PropertyDef = { id: shortId(), name: name.trim() || typeLabel(type), type }
      if (type === 'select' || type === 'multiSelect') prop.options = []
      if (type === 'status') prop.options = defaultStatusOptions()
      if (type === 'number') prop.numberFormat = 'plain'
      if (type === 'calculation') prop.calculation = { kind: extra.calculation ?? 'checkedShare' }
      if (type === 'relation') {
        if (!extra.relationDatabaseId) throw new Error('Choose the database to link to.')
        const target = this.get(extra.relationDatabaseId)
        prop.relation = { databaseId: target.id, pairedPropertyId: null }
        if (extra.twoWay !== false && target.id !== d.id) {
          // The other database gets a matching property pointing back.
          const back: PropertyDef = {
            id: shortId(),
            name: this.displayTitle(d) || 'Related',
            type: 'relation',
            relation: { databaseId: d.id, pairedPropertyId: prop.id }
          }
          prop.relation.pairedPropertyId = back.id
          target.properties.push(back)
          for (const v of target.views) v.visible.push(back.id)
          this.save(target)
        }
      }
      d.properties.push(prop)
      for (const v of d.views) v.visible.push(prop.id)
      this.save(d)
      return prop
    })
  }

  updateProperty(id: string, propertyId: string, patch: Partial<Pick<PropertyDef, 'name' | 'options' | 'calculation' | 'numberFormat'>> & { type?: PropertyType }): PropertyDef {
    return transaction(this.db, () => {
      const d = this.get(id)
      const prop = d.properties.find((p) => p.id === propertyId)
      if (!prop) throw new Error('Property not found.')
      if (patch.name !== undefined) prop.name = patch.name.trim() || prop.name
      if (patch.options !== undefined) prop.options = patch.options
      if (patch.calculation !== undefined) prop.calculation = patch.calculation
      if (patch.numberFormat !== undefined) prop.numberFormat = patch.numberFormat
      if (patch.type !== undefined && patch.type !== prop.type) {
        if (prop.type === 'title' || patch.type === 'title') throw new Error("The title property's type can't change.")
        if (patch.type === 'relation') throw new Error('Add a new relation property instead.')
        const from = prop.type
        prop.type = patch.type
        delete prop.relation
        if ((patch.type === 'select' || patch.type === 'multiSelect' || patch.type === 'status') && !prop.options) {
          prop.options = patch.type === 'status' ? defaultStatusOptions() : []
        }
        if (patch.type === 'calculation') prop.calculation = { kind: 'checkedShare' }
        this.convertValues(d.id, prop, from)
      }
      this.save(d)
      return prop
    })
  }

  /** Keeps what can be kept when a property changes type (text ↔ select, select ↔ multi-select…). */
  private convertValues(databaseId: string, prop: PropertyDef, from: PropertyType): void {
    const rows = this.rowPages(databaseId, true)
    const byName = new Map((prop.options ?? []).map((o) => [o.name.toLowerCase(), o]))
    const optionFor = (name: string): string => {
      let o = byName.get(name.toLowerCase())
      if (!o) {
        o = { id: shortId(), name, color: COLORS[byName.size % COLORS.length] }
        prop.options = [...(prop.options ?? []), o]
        byName.set(name.toLowerCase(), o)
      }
      return o.id
    }
    for (const page of rows) {
      const v = page.props[prop.id]
      if (v === undefined) continue
      let next: PropertyValue = null
      const texts = Array.isArray(v) ? v : v === null ? [] : [String(v)]
      switch (prop.type) {
        case 'text':
        case 'url':
          next = from === 'select' || from === 'multiSelect' || from === 'status' ? null : typeof v === 'string' ? v : v === null ? null : String(v)
          break
        case 'number': {
          const n = typeof v === 'number' ? v : parseFloat(String(v))
          next = Number.isFinite(n) ? n : null
          break
        }
        case 'select':
        case 'status':
          next = from === 'text' || from === 'url' ? (texts[0] ? optionFor(texts[0]) : null) : Array.isArray(v) ? (v[0] ?? null) : typeof v === 'string' ? v : null
          break
        case 'multiSelect':
          next = from === 'text' || from === 'url' ? texts.flatMap((t) => t.split(',').map((s) => s.trim()).filter(Boolean)).map(optionFor) : Array.isArray(v) ? v : typeof v === 'string' ? [v] : []
          break
        case 'checkbox':
          next = v === true || v === 'true' || v === 'Yes'
          break
        default:
          next = null
      }
      // Option ids from the old type are only valid if this property knows them.
      if ((prop.type === 'select' || prop.type === 'status') && typeof next === 'string' && !prop.options?.some((o) => o.id === next)) next = null
      if (prop.type === 'multiSelect' && Array.isArray(next)) next = next.filter((id) => prop.options?.some((o) => o.id === id))
      this.pages.setProps(page.id, { ...page.props, [prop.id]: next })
    }
  }

  deleteProperty(id: string, propertyId: string): void {
    if (propertyId === 'title') throw new Error("The title property can't be deleted.")
    transaction(this.db, () => {
      const d = this.get(id)
      const prop = d.properties.find((p) => p.id === propertyId)
      if (!prop) return
      d.properties = d.properties.filter((p) => p.id !== propertyId)
      d.views = d.views.map((v) => ({
        ...v,
        visible: v.visible.filter((p) => p !== propertyId),
        filters: v.filters.filter((f) => f.propertyId !== propertyId),
        sorts: v.sorts.filter((s) => s.propertyId !== propertyId)
      }))
      this.save(d)
      // The other side of a two-way relation becomes one-way.
      if (prop.relation?.pairedPropertyId) {
        const other = this.find(prop.relation.databaseId)
        const back = other?.properties.find((p) => p.id === prop.relation!.pairedPropertyId)
        if (other && back?.relation) {
          back.relation.pairedPropertyId = null
          this.save(other)
        }
      }
      for (const page of this.rowPages(id, true)) {
        if (propertyId in page.props) {
          const { [propertyId]: _gone, ...rest } = page.props
          this.pages.setProps(page.id, rest)
        }
      }
    })
  }

  /** Adds a choice to a select / multi-select / status property, or returns the existing one. */
  addOption(id: string, propertyId: string, name: string): SelectOption {
    const d = this.get(id)
    const prop = d.properties.find((p) => p.id === propertyId)
    if (!prop || !prop.options) throw new Error('That property has no choices.')
    const clean = name.trim()
    if (!clean) throw new Error('Type a name for the choice.')
    const existing = prop.options.find((o) => o.name.toLowerCase() === clean.toLowerCase())
    if (existing) return existing
    const option: SelectOption = { id: shortId(), name: clean.slice(0, 200), color: COLORS[prop.options.length % COLORS.length] }
    prop.options.push(option)
    this.save(d)
    return option
  }

  // ---- rows -----------------------------------------------------------------

  /** Live (or, with `includeTemplates`, also template) pages of a database. */
  rowPages(databaseId: string, includeTemplates = false): Page[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM pages WHERE database_id = ? AND trashed_at IS NULL ${includeTemplates ? '' : 'AND is_template = 0'} ORDER BY position`
      )
      .all(databaseId) as { id: string }[]
    return rows.map((r) => this.pages.get(r.id)!).filter(Boolean)
  }

  createRow(databaseId: string, init: { title?: string; props?: Record<string, PropertyValue>; templateId?: string | null; isTemplate?: boolean } = {}): Page {
    return transaction(this.db, () => {
      const d = this.get(databaseId)
      let title = init.title ?? ''
      let icon: string | null = null
      let content: string | null = null
      let props: Record<string, PropertyValue> = {}
      const templateId = init.templateId === undefined ? (init.isTemplate ? null : d.defaultTemplateId) : init.templateId
      if (templateId) {
        const template = this.pages.get(templateId)
        if (template && template.isTemplate && template.databaseId === databaseId && template.trashedAt === null) {
          title = init.title ?? template.title
          icon = template.icon
          content = template.content
          props = { ...template.props }
        }
      }
      for (const [k, v] of Object.entries(init.props ?? {})) props[k] = this.validate(d, k, v)
      const page = this.pages.create(d.pageId, title, {
        databaseId,
        props,
        icon,
        content,
        isTemplate: !!init.isTemplate
      })
      // A template's own inline databases become fresh, empty databases of the new page.
      if (content && content.includes('"database"')) {
        this.pages.setContent(page.id, this.cloneInlineDatabases(content, page.id))
      }
      // Relations copied from a template must show up on the other side too.
      for (const prop of d.properties) {
        if (prop.type === 'relation' && Array.isArray(props[prop.id])) this.syncRelation(d, prop, page.id, [], props[prop.id] as string[])
      }
      return this.pages.get(page.id)!
    })
  }

  /**
   * Notion's "Turn into page" / "Turn into inline".
   * To a page: the database gets its own page inside the page it sat in; the
   * block stays where it was and now shows the database from there.
   * To inline: the database moves into the page above its own page, which is
   * removed; links to that page become the database itself.
   */
  setInline(id: string, inline: boolean): Database {
    return transaction(this.db, () => {
      const d = this.get(id)
      if (d.inline === inline) return d
      const t = this.now()
      if (!inline) {
        const host = this.pages.get(d.pageId)
        if (!host) throw new Error('The page holding this database is missing.')
        const page = this.pages.create(host.id, d.title, { kind: 'database' })
        this.db.prepare('UPDATE databases SET page_id = ?, inline = 0, updated_at = ? WHERE id = ?').run(page.id, t, id)
        this.db.prepare('UPDATE pages SET parent_id = ? WHERE database_id = ?').run(page.id, id)
        return this.get(id)
      }
      const own = this.pages.get(d.pageId)
      if (!own?.parentId) throw new Error("A database at the top level can't be inline: first move it into a page (⋯ → Move to…).")
      const host = this.pages.get(own.parentId)!
      if (host.kind === 'database') throw new Error("A database can't sit inline in another database's page.")
      const title = own.title
      this.db.prepare('UPDATE databases SET page_id = ?, inline = 1, title = ?, updated_at = ? WHERE id = ?').run(host.id, title, t, id)
      this.db.prepare('UPDATE pages SET parent_id = ? WHERE database_id = ?').run(host.id, id)
      // Anything else that was inside the database's page goes up with it.
      this.db.prepare('UPDATE pages SET parent_id = ? WHERE parent_id = ? AND database_id IS NULL').run(host.id, own.id)
      this.db.prepare('DELETE FROM pages WHERE id = ?').run(own.id)
      // Show it in the host page: links to the old page become the database; else add it at the end.
      let shown = false
      const swap = (blocks: { type?: string; props?: Record<string, unknown>; children?: unknown[] }[]): typeof blocks =>
        blocks.map((b) => {
          if (b?.type === 'pageLink' && b.props?.pageId === own.id) {
            shown = true
            return { ...b, type: 'database', props: { databaseId: id, open: true } }
          }
          if (b?.type === 'database' && b.props?.databaseId === id) shown = true
          return Array.isArray(b?.children) ? { ...b, children: swap(b.children as typeof blocks) } : b
        })
      let blocks: { type?: string; props?: Record<string, unknown>; children?: unknown[] }[] = []
      try {
        const parsed = JSON.parse(host.content ?? '[]')
        if (Array.isArray(parsed)) blocks = parsed
      } catch {
        /* an unreadable body: just add the database */
      }
      blocks = swap(blocks)
      if (!shown) blocks.push({ type: 'database', props: { databaseId: id, open: true }, children: [] })
      this.pages.setContent(host.id, JSON.stringify(blocks))
      return this.get(id)
    })
  }

  /** Copies the structure (not the rows) of every database block in `content`. */
  cloneInlineDatabases(content: string, newHostPageId: string): string {
    let blocks: unknown
    try {
      blocks = JSON.parse(content)
    } catch {
      return content
    }
    const walk = (list: unknown): void => {
      if (!Array.isArray(list)) return
      for (const b of list as { type?: string; props?: Record<string, unknown>; children?: unknown }[]) {
        if (b?.type === 'database' && typeof b.props?.databaseId === 'string') {
          const source = this.find(b.props.databaseId)
          if (source) {
            const id = randomUUID()
            const t = this.now()
            // Relations keep pointing at the same databases, but one-way: the
            // other database doesn't get a new column for every copy.
            const properties = source.properties.map((p) =>
              p.relation ? { ...p, relation: { databaseId: p.relation.databaseId, pairedPropertyId: null } } : p
            )
            this.db
              .prepare(
                `INSERT INTO databases (id, page_id, inline, title, properties, views, created_at, updated_at)
                 VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
              )
              .run(id, newHostPageId, source.title, JSON.stringify(properties), JSON.stringify(source.views), t, t)
            b.props.databaseId = id
          }
        }
        walk(b?.children)
      }
    }
    walk(blocks)
    return JSON.stringify(blocks)
  }

  setRowProp(rowId: string, propertyId: string, value: PropertyValue): Page {
    return transaction(this.db, () => {
      const page = this.pages.get(rowId)
      if (!page || !page.databaseId) throw new Error('That page is not a database row.')
      const d = this.get(page.databaseId)
      if (propertyId === 'title') {
        this.pages.update(rowId, { title: typeof value === 'string' ? value : '' })
        return this.pages.get(rowId)!
      }
      const prop = d.properties.find((p) => p.id === propertyId)
      if (!prop) throw new Error('Property not found.')
      const clean = this.validate(d, propertyId, value)
      const before = page.props[propertyId]
      this.pages.setProps(rowId, { ...page.props, [propertyId]: clean })
      if (prop.type === 'relation') {
        this.syncRelation(d, prop, rowId, Array.isArray(before) ? (before as string[]) : [], (clean as string[]) ?? [])
      }
      return this.pages.get(rowId)!
    })
  }

  /** Keeps both sides of a two-way relation in step. */
  private syncRelation(d: Database, prop: PropertyDef, rowId: string, before: string[], after: string[]): void {
    const paired = prop.relation?.pairedPropertyId
    if (!paired) return
    const added = after.filter((id) => !before.includes(id))
    const removed = before.filter((id) => !after.includes(id))
    for (const otherId of [...added, ...removed]) {
      const other = this.pages.get(otherId)
      if (!other || other.databaseId !== prop.relation!.databaseId) continue
      const list = Array.isArray(other.props[paired]) ? [...(other.props[paired] as string[])] : []
      const next = added.includes(otherId) ? (list.includes(rowId) ? list : [...list, rowId]) : list.filter((id) => id !== rowId)
      this.pages.setProps(otherId, { ...other.props, [paired]: next })
    }
    void d
  }

  /** Checks a value against its property's type; returns the value to store. */
  private validate(d: Database, propertyId: string, value: PropertyValue): PropertyValue {
    const prop = d.properties.find((p) => p.id === propertyId)
    if (!prop) throw new Error(`Unknown property: ${propertyId}`)
    if (value === null || value === undefined) return null
    const fail = (): never => {
      throw new Error(`"${prop.name}" can't hold that value.`)
    }
    switch (prop.type) {
      case 'title':
      case 'text':
      case 'url':
        return typeof value === 'string' ? value.slice(0, 10_000) : fail()
      case 'number':
        return typeof value === 'number' && Number.isFinite(value) ? value : fail()
      case 'checkbox':
        return typeof value === 'boolean' ? value : fail()
      case 'date':
        return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value) ? value : value === '' ? null : fail()
      case 'select':
      case 'status':
        return typeof value === 'string' && prop.options?.some((o) => o.id === value) ? value : fail()
      case 'multiSelect':
        return Array.isArray(value) && value.every((v) => prop.options?.some((o) => o.id === v)) ? [...new Set(value)] : fail()
      case 'relation': {
        if (!Array.isArray(value)) return fail()
        const ids = [...new Set(value)]
        for (const id of ids) {
          const target = this.pages.get(id)
          if (!target || target.databaseId !== prop.relation?.databaseId) fail()
        }
        return ids
      }
      default:
        return fail() // created/edited time and calculations are not stored
    }
  }

  // ---- querying ---------------------------------------------------------------

  query(databaseId: string, viewId?: string | null): DatabaseQuery {
    const d = this.get(databaseId)
    const view = d.views.find((v) => v.id === viewId) ?? d.views[0]
    const rows = this.rowPages(databaseId).map((p) => this.toRow(d, p))
    const filtered = rows.filter((r) => view.filters.every((f) => matches(d, r, f)))
    if (view.sorts.length > 0) {
      filtered.sort((a, b) => {
        for (const s of view.sorts) {
          const c = compare(d, s.propertyId, a, b)
          if (c !== 0) return s.direction === 'asc' ? c : -c
        }
        return 0
      })
    }
    const templates = this.db
      .prepare('SELECT id, title, icon FROM pages WHERE database_id = ? AND is_template = 1 AND trashed_at IS NULL ORDER BY position')
      .all(databaseId) as { id: string; title: string; icon: string | null }[]
    return { database: { ...d, title: this.displayTitle(d) }, view, rows: filtered, templates }
  }

  /** A full-page database is named by its page. */
  displayTitle(d: Database): string {
    if (d.inline) return d.title
    return this.pages.get(d.pageId)?.title ?? d.title
  }

  toRow(d: Database, p: Page): DatabaseRow {
    const computed: Record<string, PropertyValue> = {}
    for (const prop of d.properties) {
      if (prop.type === 'createdTime') computed[prop.id] = p.createdAt
      else if (prop.type === 'editedTime') computed[prop.id] = p.updatedAt
      else if (prop.type === 'calculation') computed[prop.id] = calculate(d, prop, p.props)
    }
    return {
      id: p.id,
      title: p.title,
      icon: p.icon,
      props: p.props,
      computed,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      cover: p.cover ?? firstImage(p.content),
      coverY: p.cover ? p.coverY : 50
    }
  }
}

// ---- helpers ------------------------------------------------------------------

export function typeLabel(type: PropertyType): string {
  return (
    {
      title: 'Name',
      text: 'Text',
      number: 'Number',
      url: 'URL',
      select: 'Select',
      multiSelect: 'Multi-select',
      status: 'Status',
      date: 'Date',
      checkbox: 'Checkbox',
      relation: 'Relation',
      createdTime: 'Created time',
      editedTime: 'Last edited time',
      calculation: 'Progress'
    } as Record<PropertyType, string>
  )[type]
}

function calculate(d: Database, prop: PropertyDef, values: Record<string, PropertyValue>): PropertyValue {
  const calc = prop.calculation ?? { kind: 'checkedShare' }
  if (calc.kind === 'relationCount') {
    const rel = calc.propertyIds?.[0] ?? d.properties.find((p) => p.type === 'relation')?.id
    const v = rel ? values[rel] : null
    return Array.isArray(v) ? v.length : 0
  }
  // Progress: the checkboxes chosen, or every checkbox in the database.
  const boxes = calc.propertyIds?.length
    ? calc.propertyIds
    : d.properties.filter((p) => p.type === 'checkbox').map((p) => p.id)
  if (boxes.length === 0) return calc.kind === 'checkedCount' ? 0 : null
  const ticked = boxes.filter((id) => values[id] === true).length
  return calc.kind === 'checkedCount' ? ticked : ticked / boxes.length
}

function valueOf(d: Database, row: DatabaseRow, propertyId: string): PropertyValue {
  if (propertyId === 'title') return row.title
  if (propertyId in row.computed) return row.computed[propertyId]
  void d
  return row.props[propertyId] ?? null
}

function isEmpty(v: PropertyValue): boolean {
  return v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && v.length === 0)
}

/** Text used to compare a value: option names for choices, plain text otherwise. */
function textOf(prop: PropertyDef | undefined, v: PropertyValue): string {
  if (v === null || v === undefined) return ''
  if (prop?.options) {
    const ids = Array.isArray(v) ? v : [String(v)]
    return ids.map((id) => prop.options!.find((o) => o.id === id)?.name ?? '').join(', ')
  }
  return Array.isArray(v) ? v.join(', ') : String(v)
}

function matches(d: Database, row: DatabaseRow, f: ViewFilter): boolean {
  const prop = d.properties.find((p) => p.id === f.propertyId)
  const v = valueOf(d, row, f.propertyId)
  const op: FilterOp = f.op
  if (op === 'isEmpty') return isEmpty(v)
  if (op === 'isNotEmpty') return !isEmpty(v)
  const target = f.value
  if (target === undefined || target === null || target === '') return true // an unfinished filter shows everything
  const list = Array.isArray(v) ? v : null
  switch (op) {
    case 'is':
    case 'isNot': {
      let same: boolean
      if (prop?.type === 'checkbox') same = (v === true) === (target === true || target === 'true')
      else if (list) same = list.includes(String(target))
      else if (typeof v === 'number') same = v === Number(target)
      else if (prop?.options) same = v === target
      else same = fold(String(v ?? '')) === fold(String(target))
      return op === 'is' ? same : !same
    }
    case 'contains':
    case 'notContains': {
      const has = list ? list.includes(String(target)) || fold(textOf(prop, v)).includes(fold(String(target))) : fold(textOf(prop, v)).includes(fold(String(target)))
      return op === 'contains' ? has : !has
    }
    case 'gt':
    case 'lt': {
      if (v === null || v === undefined) return false
      const a = typeof v === 'number' ? v : String(v)
      const b = typeof v === 'number' ? Number(target) : String(target)
      return op === 'gt' ? a > b : a < b
    }
  }
  return true
}

function compare(d: Database, propertyId: string, a: DatabaseRow, b: DatabaseRow): number {
  const prop = d.properties.find((p) => p.id === propertyId)
  const va = valueOf(d, a, propertyId)
  const vb = valueOf(d, b, propertyId)
  const empty = (v: PropertyValue): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)
  if (empty(va) && empty(vb)) return 0
  if (empty(va)) return 1 // empty values go last
  if (empty(vb)) return -1
  if (prop?.options) {
    // Choices sort in the order they're listed in the property.
    const index = (v: PropertyValue): number => prop.options!.findIndex((o) => o.id === (Array.isArray(v) ? v[0] : v))
    return index(va) - index(vb)
  }
  if (typeof va === 'number' && typeof vb === 'number') return va - vb
  if (typeof va === 'boolean' || typeof vb === 'boolean') return Number(va === true) - Number(vb === true)
  return String(Array.isArray(va) ? va.length : va).localeCompare(String(Array.isArray(vb) ? vb.length : vb), undefined, { numeric: true, sensitivity: 'base' })
}

function firstImage(content: string | null): string | null {
  if (!content || !content.includes('"image"')) return null
  try {
    const stack = [...(JSON.parse(content) as { type?: string; props?: { url?: string }; children?: unknown[] }[])]
    while (stack.length) {
      const b = stack.shift()!
      if (b?.type === 'image' && b.props?.url) return b.props.url
      if (Array.isArray(b?.children)) stack.push(...(b.children as typeof stack))
    }
  } catch {
    /* no cover */
  }
  return null
}
