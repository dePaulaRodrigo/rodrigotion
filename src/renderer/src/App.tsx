// The whole window: sidebar on the left, open page on the right, and the
// pop-up panels (search, trash). Holds the page list and which page is open.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppInfo, Appearance, ClaudeAccess, Page, PageSummary } from '@shared/types'
import { IN_BROWSER, api, errorMessage, host } from './api'
import { ancestry, childMap } from './tree'
import { useTimeOnPage } from './useTimeOnPage'
import { Sidebar, type SidebarActions } from './components/Sidebar'
import { PageView } from './components/PageView'
import { TrashPanel } from './components/TrashPanel'
import { QuickFind } from './components/QuickFind'
import { SettingsPanel } from './components/SettingsPanel'
import { UsageDashboard } from './components/UsageDashboard'
import { HistoryPanel } from './components/HistoryPanel'
import { MovePicker } from './components/MovePicker'
import { useAppearance } from './useAppearance'
import { bridge, useDataVersion } from './bridge'
import { importDocs, markdownForClaude } from './importer'
import { ChevronsRight } from './icons'

const SAVE_DELAY = 300

/** Remembered between sessions in the window's own storage (may be unavailable). */
function remember<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}
function store(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* not important */
  }
}

export function App(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [pages, setPages] = useState<PageSummary[]>([])
  const [currentId, setCurrentId] = useState<string | null>(() => remember('lastPage', null))
  const [page, setPage] = useState<Page | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(remember<string[]>('expanded', [])))
  const [sidebarHidden, setSidebarHidden] = useState(() => remember('sidebarHidden', false))
  const [panel, setPanel] = useState<'find' | 'trash' | 'settings' | 'history' | 'usage' | null>(null)
  /** Bumped to reload the open page from disk (after restoring a version). */
  const [reloadKey, setReloadKey] = useState(0)
  const [appearance, setAppearance] = useState<Appearance | null>(null)
  const theme = useAppearance(appearance)
  const [toolbarOn, setToolbarOn] = useState<'rightclick' | 'shortcut' | 'selection'>('rightclick')
  const [toast, setToast] = useState<string | null>(null)
  /** The page being moved with "Move to…". */
  const [movingId, setMovingId] = useState<string | null>(null)
  /** 1 = 100%. Changed with Ctrl +/−/0, Ctrl + mouse wheel or the page menu. */
  const [zoom, setZoom] = useState(1)
  useEffect(() => host.onZoom(setZoom), [])
  // While an import is being read (before its pages are made): how far it is.
  useEffect(
    () =>
      host.onImportProgress(({ stage, done, total }) =>
        setToast(`${stage === 'unpacking' ? 'Unpacking the zip' : 'Reading the pages'}… ${done.toLocaleString('en')} of ${total.toLocaleString('en')}`)
      ),
    []
  )

  const children = useMemo(() => childMap(pages), [pages])
  useTimeOnPage(page?.id ?? null)

  const showError = useCallback((message: string) => setToast(message), [])
  /** A button shown in the current message (e.g. Undo); goes with it. */
  const [toastAction, setToastAction] = useState<{ label: string; run: () => void } | null>(null)
  useEffect(() => {
    if (!toast) {
      setToastAction(null)
      return
    }
    const t = setTimeout(() => setToast(null), toastAction ? 10000 : 4000)
    return () => clearTimeout(t)
  }, [toast, toastAction])

  const refresh = useCallback(async () => {
    try {
      setPages(await api.listTree())
    } catch (e) {
      showError(errorMessage(e))
    }
  }, [showError])

  useEffect(() => {
    api.appInfo().then(setInfo, () => undefined)
    api.getSettings().then((s) => {
      setAppearance(s.appearance)
      // In a browser tab the browser's own zoom is used.
      setZoom(IN_BROWSER ? 1 : s.appearance.zoom)
      setToolbarOn(s.toolbar.openOn)
    }, () => undefined)
    void refresh()
  }, [refresh])

  // ---- saving titles ------------------------------------------------------
  // Typing updates the sidebar at once; the save waits for a short pause.
  const pending = useRef(new Map<string, string>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flushTitles = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const entries = [...pending.current.entries()]
    pending.current.clear()
    return Promise.all(entries.map(([id, title]) => api.updatePage(id, { title }).catch((e) => showError(errorMessage(e)))))
  }, [showError])

  useEffect(() => {
    window.addEventListener('beforeunload', flushTitles)
    return () => window.removeEventListener('beforeunload', flushTitles)
  }, [flushTitles])

  const setTitle = useCallback(
    (id: string, title: string) => {
      setPages((list) => list.map((p) => (p.id === id ? { ...p, title } : p)))
      pending.current.set(id, title)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flushTitles, SAVE_DELAY)
    },
    [flushTitles]
  )

  const [presenting, setPresenting] = useState(false)

  const togglePresent = useCallback(() => {
    setPresenting((p) => {
      if (!p) void api.logEvent('presentation', currentId)
      return !p
    })
  }, [currentId])

  const exportPdf = useCallback(
    async (variant: 'teacher' | 'student', flushEditor: () => void) => {
      if (!page) return
      flushTitles()
      flushEditor()
      const root = document.documentElement
      const theme = root.dataset.theme
      // Paper is always light; the print styles read data-print to drop teacher notes.
      root.dataset.theme = 'light'
      root.dataset.print = variant
      try {
        // Let images (thumbnails, QR codes) finish loading before printing.
        // (at most 3 seconds: offline, a YouTube thumbnail never arrives).
        const pending = [...document.images]
          .filter((i) => !i.complete)
          .map(
            (i) =>
              new Promise<void>((resolve) => {
                i.addEventListener('load', () => resolve(), { once: true })
                i.addEventListener('error', () => resolve(), { once: true })
              })
          )
        await Promise.race([Promise.all(pending), new Promise((r) => setTimeout(r, 3000))])
        const path = await api.exportPdf(page.id, variant)
        if (path) setToast(`PDF saved: ${path}`)
      } catch (e) {
        showError(errorMessage(e))
      } finally {
        root.dataset.theme = theme
        delete root.dataset.print
      }
    },
    [page, flushTitles, showError]
  )

  /** Several pages to PDF, one file each, into a folder chosen once. */
  const exportPdfs = useCallback(
    async (ids: string[], variant: 'student' | 'teacher') => {
      let folder: string | null
      try {
        folder = await api.pickFolder()
      } catch (e) {
        showError(errorMessage(e))
        return
      }
      if (!folder) return
      flushTitles()
      const root = document.documentElement
      const theme = root.dataset.theme
      let done = 0
      try {
        for (const id of ids) {
          setToast(`Exporting ${done + 1} of ${ids.length}…`)
          setCurrentId(id)
          // Wait until that page is on screen and its images have loaded.
          for (let i = 0; i < 50; i++) {
            await new Promise((r) => setTimeout(r, 100))
            if (document.querySelector(`[data-page-id="${id}"] .bn-editor`)) break
          }
          await new Promise((r) => setTimeout(r, 400))
          root.dataset.theme = 'light'
          root.dataset.print = variant
          await api.exportPdf(id, variant, folder)
          delete root.dataset.print
          root.dataset.theme = theme
          done++
        }
        setToast(`${done} PDF${done === 1 ? '' : 's'} saved in ${folder}`)
      } catch (e) {
        showError(errorMessage(e))
      } finally {
        root.dataset.theme = theme
        delete root.dataset.print
      }
    },
    [flushTitles, showError]
  )

  // ---- opening pages ------------------------------------------------------
  useEffect(() => {
    store('lastPage', currentId)
    if (!currentId) {
      setPage(null)
      return
    }
    let cancelled = false
    api.getPage(currentId).then(
      (p) => {
        if (cancelled) return
        if (!p || p.trashedAt !== null) {
          setCurrentId(null)
          setPage(null)
        } else setPage(p)
      },
      (e) => showError(errorMessage(e))
    )
    return () => {
      cancelled = true
    }
  }, [currentId, showError])

  const open = useCallback(
    (id: string) => {
      flushTitles()
      setCurrentId(id)
      // Make the page visible in the sidebar.
      setExpanded((prev) => {
        const next = new Set(prev)
        for (const a of ancestry(pages, id).slice(0, -1)) next.add(a.id)
        store('expanded', [...next])
        return next
      })
    },
    [flushTitles, pages]
  )

  const toggle = useCallback((id: string, forceOpen?: boolean) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (forceOpen ?? !next.has(id)) next.add(id)
      else next.delete(id)
      store('expanded', [...next])
      return next
    })
  }, [])

  const toggleSidebar = useCallback(() => {
    setSidebarHidden((h) => {
      store('sidebarHidden', !h)
      return !h
    })
  }, [])

  // ---- actions ------------------------------------------------------------
  const attempt = useCallback(
    async (fn: () => Promise<unknown>) => {
      try {
        await fn()
      } catch (e) {
        showError(errorMessage(e))
      }
      await refresh()
    },
    [refresh, showError]
  )

  const create = useCallback(
    (parentId: string | null) =>
      attempt(async () => {
        flushTitles()
        const p = await api.createPage(parentId)
        if (parentId) toggle(parentId, true)
        setCurrentId(p.id)
      }),
    [attempt, flushTitles, toggle]
  )

  const trash = useCallback(
    (id: string) =>
      attempt(async () => {
        flushTitles()
        await api.trashPage(id)
        // If the open page (or one above it) went to the trash, go up to the nearest survivor.
        if (currentId && ancestry(pages, currentId).some((p) => p.id === id)) {
          const parent = pages.find((p) => p.id === id)?.parentId ?? null
          setCurrentId(parent)
        }
        setToast('Moved to the trash')
      }),
    [attempt, currentId, flushTitles, pages]
  )

  /** Several pages to the trash at once (sidebar selection), with Undo. */
  const trashMany = useCallback(
    (ids: string[]) =>
      attempt(async () => {
        flushTitles()
        // A page inside another selected page goes with it.
        const chosen = new Set(ids)
        const tops = ids.filter((id) => !ancestry(pages, id).slice(0, -1).some((a) => chosen.has(a.id)))
        for (const id of tops) await api.trashPage(id)
        if (currentId && ancestry(pages, currentId).some((p) => chosen.has(p.id))) setCurrentId(null)
        const n = ids.length
        setToast(`Moved ${n} page${n === 1 ? '' : 's'} to the trash`)
        setToastAction({
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              for (const id of tops) await api.restorePage(id)
              setToast(`Brought back ${n} page${n === 1 ? '' : 's'}`)
            })
        })
      }),
    [attempt, currentId, flushTitles, pages]
  )

  const importPages = useCallback(
    async (parentId: string | null, from: 'files' | 'folder' = 'files') => {
      try {
        flushTitles()
        if (from === 'folder') setToast('Reading the folder… (a big Notion export takes a minute)')
        const docs = from === 'folder' ? await api.pickImportFolder() : await api.pickImportFiles()
        if (docs.length === 0) return setToast(null)
        setToast(`Importing ${docs.length} ${docs.length === 1 ? 'page' : 'pages'}…`)
        const { first, count } = await importDocs(docs, parentId, (done, total) =>
          setToast(`Importing… ${done.toLocaleString()} of ${total.toLocaleString()} (${Math.round((100 * done) / total)}%)`)
        )
        await refresh()
        if (parentId) toggle(parentId, true)
        if (first) setCurrentId(first)
        setToast(`Imported ${count} ${count === 1 ? 'page' : 'pages'}`)
      } catch (e) {
        showError(errorMessage(e))
        await refresh()
      }
    },
    [flushTitles, refresh, toggle, showError]
  )

  const actions: SidebarActions = {
    open,
    create: (parentId) => void create(parentId),
    move: (id, parentId, beforeId) => void attempt(() => api.movePage(id, parentId, beforeId)),
    rename: (id, title) => {
      setTitle(id, title.replace(/[\r\n]+/g, ' '))
      if (page?.id === id) setPage({ ...page, title })
      flushTitles()
    },
    trash: (id) => void trash(id),
    trashMany: (ids) => void trashMany(ids),
    moveTo: (id) => setMovingId(id),
    favorite: (id, fav) => void attempt(() => api.setFavorite(id, fav)),
    quickFind: () => {
      setPanel('find')
      void api.logEvent('quick_find')
    },
    openTrash: () => setPanel('trash'),
    openSettings: () => setPanel('settings'),
    importPages: (parentId, from) => void importPages(parentId, from),
    createDatabase: (parentId) =>
      void attempt(async () => {
        const d = await api.createDatabase(parentId, false, '')
        if (parentId) toggle(parentId, true)
        setCurrentId(d.pageId)
      }),
    openDataFolder: () => void api.openDataFolder(),
    backupNow: () =>
      void api.backupNow().then(
        (b) => setToast(`Backup saved: ${b.name}`),
        (e) => showError(errorMessage(e))
      ),
    exportWorkspace: IN_BROWSER
      ? null
      : () => {
          setToast('Exporting the whole workspace…')
          void api.exportWorkspace().then(
            (r) => setToast(r ? `Workspace exported and checked — ${r.pages.toLocaleString('en')} pages, ${r.files.toLocaleString('en')} files (${formatSize(r.bytes)}): ${r.path}` : null),
            (e) => showError(errorMessage(e))
          )
        },
    restoreWorkspace: IN_BROWSER
      ? null
      : () =>
          void api.restoreWorkspace().then(
            (started) => started && setToast('Restoring… Rubicon will restart.'),
            (e) => showError(errorMessage(e))
          ),
    hide: toggleSidebar,
    openInBrowser: IN_BROWSER
      ? null
      : () =>
          void api.openInBrowser().then(
            () => setToast('Opened in your browser'),
            (e) => showError(errorMessage(e))
          )
  }

  // The tab's (and window's) title is the open page's, so it's easy to pick
  // when sharing a single tab in Google Meet.
  useEffect(() => {
    const t = page?.title.trim()
    document.title = t ? `${t} — Rubicon` : 'Rubicon'
  }, [page?.title])

  // ---- links inside text to other pages ("#page/<id>") ----------------------
  // The editor opens a link with window.open; a page link opens the page here.
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const original = window.open.bind(window)
    window.open = ((url?: string | URL, target?: string, features?: string) => {
      const m = String(url ?? '').match(/#page\/([\w-]+)$/)
      if (m) {
        openRef.current(m[1])
        return null
      }
      return original(url, target, features)
    }) as typeof window.open
    return () => {
      window.open = original
    }
  }, [])

  // ---- back and forward, as in a browser -----------------------------------
  // Every page change adds the page left behind to "back", except moves made
  // by these buttons themselves.
  const nav = useRef<{ back: string[]; forward: string[]; last: string | null; moving: boolean }>({
    back: [],
    forward: [],
    last: currentId,
    moving: false
  })
  const [canNav, setCanNav] = useState({ back: false, forward: false })
  useEffect(() => {
    const n = nav.current
    if (currentId === n.last) return
    if (!n.moving && n.last) {
      n.back.push(n.last)
      if (n.back.length > 200) n.back.shift()
      n.forward = []
    }
    n.moving = false
    n.last = currentId
    setCanNav({ back: n.back.length > 0, forward: n.forward.length > 0 })
  }, [currentId])
  const goNav = useCallback(
    (dir: 'back' | 'forward') => {
      const n = nav.current
      const from = dir === 'back' ? n.back : n.forward
      const to = dir === 'back' ? n.forward : n.back
      void (async () => {
        // Skip the page being shown, and pages deleted or in the trash since.
        let id = from.pop()
        while (id) {
          if (id !== n.last) {
            const p = await api.getPage(id).catch(() => null)
            if (p && p.trashedAt === null) break
          }
          id = from.pop()
        }
        if (!id) {
          setCanNav({ back: n.back.length > 0, forward: n.forward.length > 0 })
          return
        }
        if (n.last) to.push(n.last)
        n.moving = true
        open(id)
        void api.logEvent('history_nav', id, { dir })
      })()
    },
    [open]
  )
  useEffect(() => {
    // The mouse's side buttons (back = 3, forward = 4).
    const onMouse = (e: MouseEvent): void => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault()
        goNav(e.button === 3 ? 'back' : 'forward')
      }
    }
    window.addEventListener('mouseup', onMouse)
    return () => window.removeEventListener('mouseup', onMouse)
  }, [goNav])

  // ---- keyboard shortcuts -------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'F5') {
        e.preventDefault()
        togglePresent()
        return
      }
      // Back / forward: Alt+← / Alt+→ (as in browsers), Ctrl+[ / Ctrl+] (as in Notion).
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        goNav(e.key === 'ArrowLeft' ? 'back' : 'forward')
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === '[' || e.key === ']')) {
        e.preventDefault()
        goNav(e.key === '[' ? 'back' : 'forward')
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      // Zoom keys are normally handled before they reach the window (main process);
      // this catches any that arrive here, e.g. from automated tests.
      const zoomStep = key === '=' || key === '+' ? 'in' : key === '-' ? 'out' : key === '0' ? 'reset' : null
      if (zoomStep && IN_BROWSER) return // the browser's own zoom
      if (zoomStep) {
        e.preventDefault()
        void api.zoom(zoomStep).then(setZoom, () => undefined)
        return
      }
      if (key === 'n' && !e.shiftKey) {
        e.preventDefault()
        void create(null)
      } else if (key === 'p' || key === 'k') {
        e.preventDefault()
        setPanel('find')
      } else if (key === ',') {
        e.preventDefault()
        setPanel('settings')
      } else if (key === '\\') {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [create, toggleSidebar, togglePresent, goNav])

  // Editor blocks (page links, "/page") read pages and open/create them through the bridge.
  useEffect(() => bridge.update({ pages, currentPageId: currentId }), [pages, currentId])
  bridge.open = open
  bridge.error = showError
  bridge.exportPdfs = (ids, variant) => void exportPdfs(ids, variant)
  bridge.reloadPage = (id) => {
    void refresh()
    if (currentId === id) {
      void api.getPage(id).then((p) => {
        if (p) setPage(p)
        setReloadKey((k) => k + 1)
      })
    } else open(id)
  }
  // Database changes (a new full-page database, renamed rows) can change the sidebar.
  const dataVersion = useDataVersion()
  useEffect(() => {
    if (dataVersion > 0) void refresh()
  }, [dataVersion, refresh])
  bridge.createPage = async (parentId) => {
    try {
      const p = await api.createPage(parentId)
      await refresh()
      return p.id
    } catch (e) {
      showError(errorMessage(e))
      return null
    }
  }

  // ---- Claude connector ------------------------------------------------------
  // Before Claude changes a page, whatever is being typed there is saved; after,
  // the page list and the open page reload so Claude's change shows at once.
  const latest = useRef({ flushTitles, currentId })
  latest.current = { flushTitles, currentId }
  useEffect(() => {
    host.onRequest(async (kind, payload) => {
      if (kind === 'markdownToBlocks') return markdownForClaude(String(payload ?? ''))
      if (kind === 'flush') {
        await latest.current.flushTitles()
        await bridge.flushEditor(Array.isArray(payload) ? (payload as string[]) : [])
        return null
      }
      throw new Error(`Unknown request: ${kind}`)
    })
    return host.onClaudeChanged((change) => {
      void refresh()
      bridge.dataChanged()
      const open = latest.current.currentId
      if (open && change.pageIds.includes(open)) {
        void api.getPage(open).then((p) => {
          if (!p || p.trashedAt !== null) {
            setCurrentId(p?.parentId ?? null)
            return
          }
          setPage(p)
          setReloadKey((k) => k + 1)
        })
      }
    })
  }, [refresh])

  const setClaudeAccess = useCallback(
    (id: string, access: ClaudeAccess) =>
      void attempt(async () => {
        const p = await api.setClaudeAccess(id, access)
        if (page?.id === id) setPage(p)
        setToast(access === 'write' ? 'Claude can now edit this page and the pages inside it' : access === 'read' ? 'Claude can now only read this page' : 'This page now follows the page above')
      }),
    [attempt, page]
  )

  const current = page && pages.find((p) => p.id === page.id)

  return (
    <div className={`app${presenting ? ' presenting' : ''}`}>
      {!sidebarHidden && !presenting && (
        <Sidebar
          pages={pages}
          tree={children}
          currentId={currentId}
          expanded={expanded}
          toggle={toggle}
          actions={actions}
          version={info?.version ?? ''}
          dev={info?.dev ?? false}
        />
      )}

      {currentId && page?.id !== currentId ? (
        // The page that was clicked is still loading: show nothing rather than the old one.
        <main className="page-area" />
      ) : page ? (
        <PageView
          key={`${page.id}:${reloadKey}`}
          page={page}
          trail={
            current
              ? ancestry(pages, page.id)
              : [...ancestry(pages, page.parentId), { id: page.id, parentId: page.parentId, title: page.title, icon: page.icon, position: 0, favorite: false }]
          }
          subPages={children.get(page.id) ?? []}
          favorite={current?.favorite ?? false}
          sidebarHidden={sidebarHidden}
          onShowSidebar={toggleSidebar}
          canBack={canNav.back}
          canForward={canNav.forward}
          onNav={goNav}
          onOpen={open}
          onTitle={setTitle}
          onIcon={(id, icon) =>
            void attempt(async () => {
              flushTitles() // so the page that comes back has the latest title
              setPage(await api.updatePage(id, { icon }))
            })
          }
          onCover={(id, patch) =>
            void attempt(async () => {
              flushTitles()
              setPage(await api.updatePage(id, patch))
            })
          }
          onCreate={(parentId) => void create(parentId)}
          onFavorite={actions.favorite}
          onTrash={actions.trash}
          onHistory={() => {
            flushTitles()
            setPanel('history')
          }}
          theme={theme}
          toolbarOn={toolbarOn}
          presenting={presenting}
          onPresent={togglePresent}
          onExportPdf={(variant, flush) => void exportPdf(variant, flush)}
          onImport={(parentId) => void importPages(parentId)}
          onClaudeAccess={setClaudeAccess}
          onMoveTo={(id) => setMovingId(id)}
          zoom={zoom}
          onZoom={(step) => void api.zoom(step).then(setZoom, (e) => showError(errorMessage(e)))}
          onError={showError}
        />
      ) : (
        <main className="page-area empty-state">
          {sidebarHidden && (
            <div className="topbar">
              <button className="topbar-button" onClick={toggleSidebar}>
                <ChevronsRight size={16} strokeWidth={1.6} />
              </button>
            </div>
          )}
          <div className="empty-message">
            <p>{pages.length === 0 ? 'Your workspace is empty.' : 'No page open.'}</p>
            <button className="primary-button" onClick={() => void create(null)}>
              New page
            </button>
          </div>
        </main>
      )}

      {movingId && (
        <MovePicker
          pages={pages}
          pageId={movingId}
          onClose={() => setMovingId(null)}
          onMove={(parentId) => {
            const id = movingId
            void attempt(async () => {
              flushTitles()
              await api.movePage(id, parentId, null)
              if (parentId) toggle(parentId, true)
              const where = parentId ? pages.find((p) => p.id === parentId)?.title || 'Untitled' : 'the top level'
              setToast(`Moved to ${where}`)
            })
          }}
        />
      )}
      {panel === 'find' && <QuickFind pages={pages} onOpen={open} onClose={() => setPanel(null)} />}
      {panel === 'trash' && (
        <TrashPanel onClose={() => setPanel(null)} onChanged={() => void refresh()} onError={showError} />
      )}
      {panel === 'history' && page && (
        <HistoryPanel
          pageId={page.id}
          onClose={() => setPanel(null)}
          onError={showError}
          onRestored={() => {
            void api.getPage(page.id).then((p) => {
              if (p) setPage(p)
              setReloadKey((k) => k + 1)
            })
            void refresh()
            setToast('Version restored')
          }}
        />
      )}
      {panel === 'usage' && <UsageDashboard onOpen={open} onClose={() => setPanel(null)} />}
      {panel === 'settings' && appearance && (
        <SettingsPanel
          appearance={appearance}
          onChange={(patch) => {
            setAppearance({ ...appearance, ...patch })
            api.setAppearance(patch).catch((e) => showError(errorMessage(e)))
          }}
          onClose={() => setPanel(null)}
          onOpenUsage={() => setPanel('usage')}
        />
      )}
      {toast && (
        <div className="toast">
          {toast}
          {toastAction && (
            <button
              className="toast-action"
              onClick={() => {
                const run = toastAction.run
                setToast(null)
                run()
              }}
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
