# Notes for Claude

Rubicon (named Rodrigotion until v0.7.0) is Rodrigo's personal, local-only
Notion replacement. He doesn't
program; he decides what he wants and tests it. Explain changes in plain
language, one idea at a time, and don't ask him to run commands unless needed.

## Layout

- `src/core/` — the core library. **Every change to data goes through here**
  (`Workspace` in `workspace.ts`). The window uses it now; the Claude connector
  (phase 5) must use it too, so permissions, history and the usage log can't be
  skipped. No Electron imports in core.
- `src/main/` — Electron main process: window, IPC, start-up, maintenance timer.
- `src/preload/` — exposes `window.rodrigotion` with exactly the methods in
  `src/shared/api.ts`.
- `src/shared/` — types and the API list shared by all parts.
- `src/renderer/` — React interface.
- `tests/` — core tests (vitest, run inside Electron's Node).
- `scripts/smoke.mjs` — Playwright click-through of the built app.

## Rules

- Storage is `node:sqlite` (built into Electron). No native modules.
- Schema changes: append a new entry to `MIGRATIONS` in `src/core/db.ts`.
  Never edit one that has shipped.
- New IPC method: add it to `RodrigotionApi` and `API_METHODS` in
  `src/shared/api.ts`, then a handler in `src/main/index.ts`.
- New settings: add to `Settings` and `DEFAULT_SETTINGS`; old files keep working.
- Record usage events for new user actions (`EventType` in `src/shared/types.ts`).
- Before pushing: `npm run typecheck`, `npm test`, `npm run build`,
  `xvfb-run -a npm run smoke`, `smoke:db`, `smoke:claude`, `smoke:notion`
  `smoke:browser` (needs Chrome; APP_EXECUTABLE=… tests a packaged app) and
  `smoke:drag` (block moves, columns, cropping; pictures in scripts/fixtures),
  `smoke:pictures` (picture icons, covers, usage dashboard), `smoke:export`.
- Anything Claude can do goes through ClaudeConnector, which checks access;
  never add a connector path that writes without requireWrite.
- Dev runs use `~/Rodrigotion-dev`; never point tests at `~/Rodrigotion`.

## Phases

1. Foundation — done (v0.1.0)
1b. Light/dark theme and font choice (Roboto, Lexend, Source Serif 4) — done
2. Editor (BlockNote) — done (v0.2.0): blocks incl. callout, teacher-only,
   YouTube embed, columns; right-click toolbar; images/audio in files/;
   30-day history; presentation mode (F5); teacher/student PDF export.
   v0.2.1: Notion slash names (blocks.tsx NOTION_NAMES), page link + TOC
   blocks, single-page import (core/importer.ts + renderer/importer.ts).
   v0.2.2: BlockMenu.tsx replaces BlockNote's toolbar (turn into, colours);
   opens on right-click or a click on selected text.
   v0.2.3: Lucide icons (renderer/icons.tsx), drag handle opens BlockMenu in
   block mode, System font, import tidying (tidyBlocks).
   Not yet: image page icons and covers, bookmark previews, batch PDF export
   (comes with databases), dates/mentions.
3. Databases — done (v0.3.0): core/databases.ts (rows/templates are pages
   with database_id/props/is_template), renderer/database/*. Inline database
   block 'database' {databaseId}; full-page = page kind 'database'.
   CSV import → database (renderer/csv.ts guesses types).
   Tests: tests/databases.test.ts, scripts/smoke-db.mjs.
4. Notion import — started (v0.3.1): relation columns linked across imported
   databases (renderer/importer.ts linkRelations), emoji icons from HTML.
   v0.4.1 (from his first real export, a student page in Markdown & CSV):
   a CSV linked from a page's body is imported as an inline database there
   (Notion's folder name lacks the page id, so the link is the clue); a "50%"
   column matching the ticked share of the checkboxes becomes the Progress
   calculation; a select column named Status becomes a status column; select
   options in natural order; notion.com links (linked views of databases kept
   elsewhere) become a gray note. Test: scripts/smoke-notion.mjs.
   v0.4.2: core/importer.ts parentOf matches id-less folders ("2026/") to
   "2026 <id>.csv/.md" (row pages of databases exported alone came in empty).
   Linked view = slash items from blocks.tsx linkedViewItems (only when a
   query is typed). MovePicker.tsx ("Move to…"). Shift-click range in
   DatabaseView Table (anchor = last plain click, replaces selection).
   v0.4.3: zoom (settings.appearance.zoom, ZOOM_STEPS in shared/types; main
   before-input-event + zoom-changed, window keydown as fallback; zoom-pill in
   PageView); databases.setInline ("Turn into page"/"inline", ⋯ in the
   DatabaseView toolbar); drag-handle dots redrawn with CSS d: path() (r 1.8).
   Hooks in DatabaseView must stay above its early return (React #310).
   v0.4.4: « hide button in the sidebar top (.sidebar-hide, shows on hover);
   presentation mode stays editable (only hides chrome); spellcheck off
   (webPreferences + <html spellcheck=false>) — he doesn't want red lines;
   "+ Add a page inside" under pages removed (he uses /page).
   v0.4.5: Editor.tsx margin-drag fix — while a text drag is outside the
   line's column, preventDefault on mousemove and sel.extend to the line's
   start/end (line found via .bn-block-content at the editor's middle x);
   otherwise Chromium jumped the selection to the top. Covered in smoke.mjs.
   v0.4.6: drop cursor 3px rgba(35,131,226,.6) (editorOptions.dropCursor in
   blocks.tsx); block drags over the left margin get clientX moved to the
   editor's middle (Editor.tsx, capture dragover/drop) so the multi-column
   "left" edge (= new column) no longer triggers — columns via right edge
   only. Own SideMenuController with offset() centring + ⋮⋮ on the first
   text line (BlockNote's fixed heading nudges were for its larger sizes;
   reference is a virtual element, block = contextElement). Numbered-list
   marker fixed 24px, right-aligned. Slash icons are Lucide (no emojis).
   smoke.mjs: waits for the filtered slash item before Enter (was flaky).
   v0.5.0: browser access (for sharing one tab in Google Meet).
   main/webServer.ts: 127.0.0.1:7417 (next free up to +20), serves out/renderer,
   POST /api/<method> (same handlers via callApi in main/index.ts), GET
   /files/<name> (Range), GET /api/events (SSE 'changed'). Pass: token in
   <data>/browser-access.json → /open?t= sets HttpOnly SameSite=Strict cookie;
   Host must be ours; API needs X-Rodrigotion: 1 and our Origin. Off by
   default (settings.browser.enabled). shared/wire.ts carries Uint8Array as
   {$bytes}. renderer/browserApi.ts replaces window.rodrigotion in a tab:
   rodrigotion-file://file/ ⇄ <origin>/files/ rewritten on the wire (stored
   pages never change); import = file input → importFiles; PDF = window.print;
   zoom = browser's. callApi/changeOf announce changes to the window
   ('claude-changed') and other tabs, except the one that made them.
   v0.5.1: renderer/blockDrag.ts does all ⋮⋮ block moves itself (BlockNote's
   line, drop and side-by-side code disagreed): starts the drag for the block
   beside the grabbed handle (BlockNote's sideMenu record goes stale after
   moves — PM reuses DOM; and its start sometimes set no view.dragging),
   view.dragging = doc.slice(sel) (bare blockContainers, like BlockNote's);
   own line (.block-drop-line; BlockNote's horizontal cursor hidden via
   body.block-dragging) from findTarget (rows = .bn-block-outer /
   .bn-block-column-list; top/bottom half; recurses into columns and nested
   groups); side-by-side via detectEdgePosition + placeSideBySide (mirrors
   xl-multi-column's handleDrop); only the first drop of a drag counts; after
   a drop: cursor into text, sideMenu.blockDragEnd(), dragleave clears
   BlockNote's line. Side menu: data-in-column on the floating element
   (offset fn) → only ⋮⋮, flush to the block, in 2nd/3rd columns. Dots r 1.62.
   .bn-block-column overflow visible. CropDialog.tsx (right-click image →
   Menu → dialog; canvas → uploadFile → updateBlock url); rodrigotion-file://
   is corsEnabled with ACAO * so canvases can read it. Favourites renamed
   "Pinned" (pin icons); data is still page.favorite.
   v0.6.0: picture icons = page.icon holding a file address (shared/icon.ts
   isImageIcon/iconText; PageIcon renders <img>; connector shows 🖼️); covers
   = page.cover + cover_y (migration 5, 0–100, object-position); PageView
   cover UI (change / reposition by dragging / remove), icon overlaps it;
   renderer/pictures.ts picks + uploads; gallery prefers page.cover.
   v0.6.1 (from his real HTML export, ~635 MB, 7–11 MB PNG screenshots):
   Notion HTML = .collection-content boxes linking "X_all.csv" (fromHtml makes
   them a sole-link paragraph → inline database via csvKeyOf), full-page DB =
   "X <id>.html" holding only the CSV link (databasePages: skipped, its icon
   goes on the database page), figure.link-to-page → pageLink blocks resolved
   after all pages exist ("import:<key>" placeholders), "Untitled Database"
   CSV ↔ "Untitled/" folder alias (core/importer.ts), duplicate row titles
   matched by the row's cell values in the page text (pageFor), picture icon
   (.page-header-icon img) and cover (img.page-cover-image) kept, <style>
   stripped. pickImportFolder (dialog / RODRIGOTION_IMPORT_FOLDER; browser:
   webkitdirectory → importFiles keeps relative paths). importDocs onProgress
   → toast. Import button opens a menu (Files… / A folder…).
   v0.7.0: renamed Rubicon. Only shown names changed (productName, titles,
   messages, MCP serverInfo.title); kept: npm name/appId/MCP server name
   "rodrigotion", window.rodrigotion, RODRIGOTION_* env, X-Rodrigotion, the
   rodrigotion-file:// scheme and the data folder ~/Rodrigotion. The .deb now
   installs to /opt/Rubicon, so ClaudeConnector.repairClaudeEntry fixes the
   program path in Claude desktop's settings on start (smoke:claude checks).
   Logo: build/icon.svg (stroke R clipped to cap height, 20px left of centre
   for optical balance) → icon.png/.ico; renderer/AppLogo.tsx is the same R
   in theme colours for the sidebar.
   Also v0.7.0: core/exporter.ts — exportWorkspace (fflate streaming Zip:
   README.txt, workspace.db via sqlite backup, settings.json, files/ stored,
   pages/ readable Markdown tree incl. row properties; no ZIP64, so >3.8 GB of
   files is refused); stageRestore (only workspace.db/settings.json/files/*,
   zip-slip safe → <data>/.restore-pending) + applyPendingRestore (main, before
   Workspace.open; old data → backups/before-restore/<time>/). Workspace menu:
   "Export the whole workspace…" / "Restore from an export…" (not in browser
   tabs). Env for tests: RODRIGOTION_EXPORT_FILE, RODRIGOTION_RESTORE_FILE,
   RODRIGOTION_NO_RELAUNCH. Tests: tests/exporter.test.ts, smoke:export.
   v0.7.1 (from his full HTML import, which came in flat): core/importer.ts
   matches Notion's "X abcd-wxyz" folders (same-named siblings; id's first/
   last 4) and gives a plain "X" folder to the same-named database whose coded
   folder is absent; folders with no page of their own get a holder page named
   after them ("Notion import" for (…_)Export-<id>; a lone holder inside a
   holder is collapsed); attachments/ PDFs aren't pages. Folder imports keep
   the folder's name as the first path part (main pickImportFolder, browser
   webkitRelativePath), so an import lands in one page. Sidebar multi-select
   (Ctrl/Shift-click, .sidebar-selection bar, Delete/Esc, menu) → trashMany
   with an Undo toast (toastAction). Back/forward (App nav ref; skips trashed
   pages; Alt+←/→, Ctrl+[/], mouse buttons 3/4; .nav-buttons in the topbar).
   CSS: database block never shows BlockNote's selected-node tint (pages that
   start with a database opened with it selected); .bn-block with a
   background colour is rounded too (BlockNote paints it there as well).
   v0.7.2 (his 634 MB Notion zip crashed the app): core/unzip.ts unzipFileTo
   reads the central directory (ZIP64 too) and writes one entry at a time;
   importer SourceFile may be lazy ({path, read}); filesInZip (unpacks to
   <data>/.import-tmp/, inner zips too) and filesInFolder; main's pickImport*
   use them (peak main memory for a 630 MB zip: 1.8 GB → 0.47 GB).
   stageRestore uses unzipFileTo. Tests: tests/unzip.test.ts (+fixtures).
   His export has no "Students" page (students are top-level in Notion's
   workspace export); suggested exporting that page alone from Notion.
   v0.7.3: Workspace.emptyTrash (API emptyTrash, event trash_empty; Trash
   panel footer button with one confirmation); word counter (shared/
   wordCount.ts countWords/wordsIn; Editor onWordCount after typing pauses
   and on selection change; .word-count bottom right of .page-area, hidden in
   presentations/print). Tests: tests/wordCount.test.ts, core emptyTrash,
   smoke:export (counter, empty trash).
   His Notion (seen via the Notion connector): top-level "Notion" database →
   row "Work" → page "Students" → inline databases "Active Students" /
   "Inactive Students" (rows = student pages) + "Student Achievements". The
   workspace export dropped that chain and some students (e.g. Thiago
   Freitas, Marcio Eduardo); advised exporting "Work" (or "Students") alone.
   v0.7.4 (code review): exportWorkspace checks its own zip before renaming
   (listZip has every part; workspace.db inside passes integrity_check and
   has the copy's page count; readable copy covers every live page —
   templates included, unreachable ones under "Pages without a place/");
   stageRestore refuses a damaged workspace.db (checkDatabase). Backups hard-
   link stored files (Backups.copyFiles; link from an earlier backup or copy
   on another drive) and shareOldCopies swaps pre-0.7.4 copies for links —
   they were 27 full copies of files/. Workspace.removeUnusedFiles (files no
   page/history/database names; 2-day grace by real mtime; store() touches
   re-stored files) runs in maintenance and emptyTrash. deleteForever drops
   orphan database rows; the 30-day purge goes through deleteForever (sub-
   pages' history was left behind). Editor keeps changes dirty when a save
   fails; browser tab saves use fetch keepalive under 60 KB.
   v0.7.5 (his big zip import and Empty trash froze the app — Ubuntu's "not
   responding" — for 20 s+): long main-process work now runs as generators
   driven by async wrappers that yield every 15 ms (importer prepareSteps/
   prepareImportAsync + breathe(); unzip unzipSteps/unzipFileToAsync;
   Workspace.unusedFileSteps/removeUnusedFilesAsync; exporter awaits breathe
   per file; stageRestore is async). Import progress → 'import-progress'
   (host.onImportProgress; toasts "Unpacking the zip… / Reading the pages…").
   Trash: Workspace.deleteTrashed(roots) deletes in ONE transaction (one disk
   sync, not one per page; 2,641 pages 776 → 90 ms on a fast disk); used by
   deleteForever, emptyTrash and the 30-day purge; emptyTrash leaves files to
   removeUnusedFilesAsync in the background (main). PageStore.deleteForever
   removed. Measured freeze for a 630 MB zip: 21 s → 0.3–0.5 s.
   v0.7.6 (his 2.2 GB Markdown & CSV workspace export, 29 Nov — the full
   Notion → Work → Students → Active Students (rows) → student → lesson tables
   chain is there): renderer/importer.ts dropViewSettings removes the
   "sort:"/"filter:" blocks Notion writes under a CSV link; Markdown database
   pages ("X.md" holding only the link to "X_all.csv") are databasePages like
   HTML ones (never skip the CSV itself: same key); placeBlocks (sole CSV link →
   database, sole page link → pageLink, notion.com → note, links inside text to
   imported pages → "#page/<id>") is used for page bodies AND rows (importDatabase
   `place`); a doc whose parent is a row finds it via rowIds. PAGE_LINK
   "#page/<id>": App overrides window.open (BlockNote's link "open" button) to
   open the page. Checked on a slice of his real export (Ana Paula Borgo: five
   inline tables). Test: smoke-notion part 3. Release workflow: a release job
   makes the GitHub release first, then each build uploads its installer
   straight to it (artifact storage filled up at 9.3 GB and blocked releases).
   v1.0.0 (29 Nov 2026, his list for 1.0): selected-block tint hidden for
   pageLink and toc too; inline databases fold (block prop `open`, default
   false = folded; slash/turn-into-inline insert open: true; DatabaseView
   collapsed/onToggle, .db-fold ▸ + .db-folded-title with row count);
   gallery cards show no page icons and honour the cover's coverY
   (DatabaseRow.coverY); page outline (components/PageOutline.tsx: 3+
   headings → lines at the right of .page-area, list on hover, click scrolls
   .page-scroll, active = last heading above the top; Editor onOutline with
   the word count recount). Importer: a link whose address has an unclosed
   "(" (Notion cut the file name) gets it as %28; "Untitled abcd-wxyz" folders
   ↔ "Untitled Database <id>" CSVs; holder titles drop the code. Checked
   against his real 2.2 GB import through the connector (structure right, no
   CSV links left).
   Still to do: linked views of databases kept elsewhere (the "2026" class log
   in the Markdown export was one).
5. Claude connector (MCP) and stats dashboard. Connector done (v0.4.0), built
   before finishing phase 4 so Claude can look at imported pages:
   core/claude/connector.ts (tools; every write: requireWrite → host.beforeWrite
   → ws.claudeChange → host.afterWrite), access.ts (inherit rule, default from
   settings.claude), markdown.ts (blocks → Markdown/outline), blockEdit.ts
   (edit_blocks ops; KNOWN_BLOCK_TYPES must match renderer/blocks.tsx), mcp.ts
   (JSON-RPC). main/connector.ts: HTTP on 127.0.0.1 with a token, info in
   <data>/claude-connector.json; asks the window (preload 'main-request') to
   turn Markdown into blocks (renderer/importer.ts markdownForClaude) and to
   save the open page first; 'claude-changed' reloads it. resources/
   claude-bridge.cjs is copied to <data>/ and run by Claude desktop with
   ELECTRON_RUN_AS_NODE=1; it lists tools while the app is closed and starts
   the app on a tool call. Tests: tests/claude.test.ts, scripts/smoke-claude.mjs.
   Stats (v0.6.0): core/stats.ts usageStats (raw events + event_daily; day/
   week/month buckets; byHour from raw only; top pages; previous period) and
   statsText; UsageDashboard.tsx (Settings → Usage, panel 'usage'), single-
   series bars in the accent blue (#2383e2 checked on both themes);
   UsageSettings.tsx (pause = settings.stats.recording, clear). Connector tool
   get_usage_stats. Tests: tests/stats.test.ts, scripts/smoke-pictures.mjs.

## Future work (from the v0.7.4 review; also in the Rubicon project doc
## "rubicon-future-work.md")

- Split App.tsx, database/DatabaseView.tsx, renderer/importer.ts and
  core/claude/connector.ts (700–800 lines each); behaviour unchanged.
- Notion importer: add sample exports to the tests as new cases turn up.
- Export: ZIP64 when writing (now refused over 3.8 GB of files; ~65k entries).
- Windows: add a Windows run of the smoke tests to CI.
- Search: SQLite FTS5 if workspaces reach tens of thousands of pages.
- Linked views of databases kept elsewhere; his re-import from the Notion
  "Work" page (direct import via the Notion API if exports stay incomplete);
  confirm "Pinned" is what he meant.
