// What Claude may do with a page. Each page is 'read', 'write' or 'inherit';
// 'inherit' takes the setting of the nearest page above that has one, and the
// default from settings at the top. Database rows sit below their database's
// page, so a database inherits like any other page.

import type { ClaudeAccess } from '@shared/types'
import type { PageStore } from '../pages'

export interface AccessInfo {
  access: 'read' | 'write'
  /** The page whose own setting decided it; null = the default from settings. */
  decidedBy: string | null
}

export function effectiveAccess(pages: PageStore, pageId: string | null, defaultAccess: 'read' | 'write'): AccessInfo {
  const seen = new Set<string>()
  let id = pageId
  while (id && !seen.has(id)) {
    seen.add(id)
    const page = pages.get(id)
    if (!page) break
    const own: ClaudeAccess = page.claudeAccess
    if (own === 'read' || own === 'write') return { access: own, decidedBy: page.id }
    id = page.parentId
  }
  return { access: defaultAccess, decidedBy: null }
}
