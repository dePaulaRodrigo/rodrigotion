// Helpers for working with the flat page list as a tree.

import type { PageSummary } from '@shared/types'

export type ChildMap = Map<string | null, PageSummary[]>

export function childMap(pages: PageSummary[]): ChildMap {
  const map: ChildMap = new Map()
  for (const p of pages) {
    const list = map.get(p.parentId) ?? []
    list.push(p)
    map.set(p.parentId, list)
  }
  for (const list of map.values()) list.sort((a, b) => a.position - b.position)
  return map
}

export function ancestry(pages: PageSummary[], id: string | null): PageSummary[] {
  const byId = new Map(pages.map((p) => [p.id, p]))
  const chain: PageSummary[] = []
  let current = id ? byId.get(id) : undefined
  while (current && chain.length < 100) {
    chain.unshift(current)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return chain
}

export function isInside(pages: PageSummary[], id: string, maybeAncestor: string): boolean {
  return ancestry(pages, id).some((p) => p.id === maybeAncestor)
}

export function displayTitle(title: string): string {
  return title.trim() === '' ? 'Untitled' : title
}

/** Lower-case and without accents, so "licao" finds "Lição". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}
