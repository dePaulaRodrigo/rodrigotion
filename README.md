# Rubicon

(Called Rodrigotion until v0.7.0. The data folder and the internal names
kept the old name, so nothing moved.)

A personal, local-only replacement for Notion. It runs on one computer, keeps
everything in one folder, and looks and feels like Notion without the parts
built for teams.

The full plan (scope, architecture, phases) is in the Rodrigotion spec doc in
the Claude project.

## Status

**v0.6.1**

- **Notion's HTML export** imports properly: databases come back inside their
  pages (or as full-page databases like a class log), with every class page
  matched to its row, even when two classes share a name; picture icons,
  covers and pictures in columns come along; links to other pages become
  page links
- **Import a folder**: Import → "A folder…" takes an unzipped Notion export
  (no need to zip it again). A big import shows how far it has got

**v0.6.0**

- **Pictures as page icons**: click a page's icon (or "Add icon") → Upload a
  picture. Shows in the sidebar, the breadcrumbs, links and galleries
- **Page covers**: hover above the title → Add cover. Hover the cover to
  change it, reposition it (drag the picture up or down) or remove it.
  Database galleries show a page's cover when it has one
- **Usage dashboard**: Settings → Usage → Open usage dashboard. Time on
  pages, days used, pages opened and edited, presentations, PDFs and more,
  for 7 days, 30 days, 3 months, a year or everything; time per day and by
  hour of the day; the most-used pages (click one to open it). Recording can
  be paused or cleared there. Everything stays on this computer. Claude can
  read the same numbers (get_usage_stats)

**v0.5.1**

- **Dragging blocks** works the way it looks: the blue line and the drop
  always agree (top half of a block → above it, bottom half → below it, also
  inside columns and over big pictures); the right block is always the one
  dragged; side by side (a block's right edge) no longer leaves copies behind
- The + and ⋮⋮ beside blocks in the 2nd and 3rd columns no longer cover the
  column on the left; the ⋮⋮ dots are 10% smaller again
- No scroll bar beside columns while dragging (the page doesn't shake)
- **Crop pictures**: right-click a picture → A4 landscape, A4 portrait,
  Square or Circle; move the frame, resize it from the corner or with the
  mouse wheel. Ctrl+Z undoes it
- **Pinned** pages: the pin at the top right of a page (or ⋯ → Pin to the
  sidebar) keeps it in the "Pinned" list at the top of the sidebar

**v0.5.0**

- **Open in browser** (menu under the name Rubicon, or Settings →
  Browser): Rubicon in a Chrome tab on this computer, so you can share
  just that tab in Google Meet, sound included. Changes show in the app and
  the tab alike. Only this computer can open it. In the tab: importing uses
  the browser's file picker, PDFs come from the print dialog ("Save as PDF"),
  zoom is the browser's own, and F5 still presents (Ctrl+N belongs to the
  browser — use "New page" in the sidebar)

**v0.4.6**

- **Dragging blocks**: a thin blue line shows where the block will land;
  no more tall upright bars across the text while dragging from the ⋮⋮
  handle (to make columns, drop on the right edge of a block)
- The + and ⋮⋮ beside headings line up with the heading's text
- Numbered lists: "31." and "1." items start their text in the same place
- Drawn line icons (no emojis) for Page, Link to page, databases, Callout,
  Teacher only, Table of contents, Video, Embed and linked views in the / menu

**v0.4.5**

- Selecting text by dragging into the left (or right) margin now stops at
  the start (or end) of the line under the mouse, instead of jumping to the
  top of the page

**v0.4.4**

- **Hide the sidebar**: hover the sidebar and click « next to the name (or
  Ctrl+\). The » in the top bar brings it back
- **Write while presenting**: F5 still hides the sidebar and controls, but
  the page can now be edited
- **No spelling underlines** anywhere in the app
- The "+ Add a page inside" link under pages is gone — use /page

**v0.4.3**

- **Zoom**: Ctrl + / Ctrl − (Ctrl 0 for 100%), Ctrl + mouse wheel, or the
  page's ⋯ menu. The size shows in the top bar and is remembered
- **Turn into page / Turn into inline database**: the ⋯ button in a
  database's toolbar. A page keeps showing it where it was in the text
- The drag handle's dots are 10% smaller

**v0.4.2**

- **Move to…** in a page's ⋯ menu and the sidebar menu: put a page (or a
  database) inside another page, or back at the top level
- **Linked view**: show an existing database inside a page, among the text.
  Type `/` and the database's name (or "linked") and pick it
- **Shift-click** in a database selects every row from the last one clicked
- Text in coloured tags (Level, Status…) is centred in every font
- Notion import: class pages of a database exported on its own now come with
  their content (Notion names their folder without the id)

**v0.4.1** — Notion import, checked against a real export

- Databases linked inside a page come in as inline databases in that page
- Notion's Progress formula becomes the app's Progress calculation (it keeps
  counting the ticked boxes)
- A Status column comes in as a real Status column; choices like levels are
  listed in order (A1, A2, B1…)
- A linked view of a database kept elsewhere in Notion becomes a short note
  saying what to import

**v0.4.0 — Claude connector** (first part of phase 5, built before the rest of phase 4)

- Claude (the desktop app, and chats linked to this computer) can list,
  search and read pages and databases, write pages, make precise edits to
  blocks, and add or update database rows
- Each page is **read-only for Claude** or **Claude can edit**, set in the
  page's ⋯ menu; pages inside follow the page above. Default: read-only.
  The top bar shows which applies
- Every change Claude makes is recorded in the page history (undo in one step)
  and in Settings → Claude → "What Claude did lately", refusals included
- Settings → Claude: turn it off, change the default, and "Add to Claude
  desktop" (one click, keeps your other Claude settings)
- If Rubicon is closed when Claude needs it, it opens by itself

**v0.3.1** (start of phase 4)

- Notion import links databases to each other: a relation column in one
  exported database becomes a real relation to the other's rows
- Notion page emoji icons come across (HTML exports)

**Phase 3 — Databases** (v0.3.0)

- Full-page databases (database button next to "Pages" in the sidebar, a page's
  ⋯ menu, or `/database full page`) and inline ones (`/database inline`)
- Property types: text, number, URL, select, multi-select, status, date,
  checkbox, relation (two-way), created/edited time, and calculations
  (Progress = share of checkboxes ticked, ticked count, linked-page count)
- Table and gallery views, several per database; filters (all must match),
  sorts on several levels, show/hide and reorder columns, resize columns
- Every row is a page, with its properties listed under the title
- Templates (New ▾): a template can contain inline databases; each new row
  gets its own empty copy (e.g. a student page with its monthly checklist)
- Select rows → Export PDFs (student or teacher), one file each
- Importing a CSV (or a Notion database export) makes a real database:
  column types are guessed, and Notion's row pages come in as the rows' bodies

**v0.2.3**

- Line icons (Lucide, the free set closest to Notion's) for the app's buttons
  and for pages without an emoji; emojis still work on pages
- Click a block's drag handle (⋮⋮): Turn into, Color, Duplicate, Delete for the
  whole block
- \+ and ⋮⋮ sit further from the text, as in Notion; rounded coloured blocks,
  highlights, images and selected blocks
- "System" font option
- Import: id-only file names fall back to the first heading as title; lone
  YouTube links become players; Notion's `attachment:` videos and images that
  aren't in the export become a gray note naming the missing file

**v0.2.2**

- Select text, then click on it (or right-click anywhere in the text): a box
  with bold/italic/underline/strike/code/link, **Turn into** and **Color**
  (text colour for the selected words, background for the whole block)
- Typing `50. ` at the start of a block starts a numbered list at 50

**v0.2.1**

- Slash menu uses Notion's names and shortcuts: `/text`, `/h1`–`/h3`, `/todo`,
  `/bullet`, `/num`, `/toggle`, `/th1`, `/quote`, `/div`, `/callout`, `/code`,
  `/table`, `/img`, `/video`, `/audio`, `/file`, `/embed`, `/page`, `/link`,
  `/toc`, `/col`, and colours like `/red` or `/gray background`
- New blocks: Page (sub-page), Link to page, Table of contents
- Import pages: sidebar → Import, or a page's ⋯ menu → Import pages into this
  one. Markdown, HTML, CSV (as a table), PDF (text only) or a Notion export .zip.
  Notion's callouts, toggles, columns, colours, highlights, images and
  sub-pages come across.

**Phase 2 — Editor** (v0.2.0)

- Notion-style block editor: type `/` for blocks, drag handles, Markdown shortcuts
- Headings, lists, to-dos, toggles and toggle headings, quotes, tables, code,
  dividers, callouts, 2–4 columns, text and background colours
- Formatting toolbar on **right-click** (or Ctrl+.), never on plain selection
- Images and audio files stored inside the app; YouTube/Vimeo links play in the page
- 🍎 Teacher-only block: hidden while presenting and in the student PDF
- Page history (page menu ⋯ → Page history): 30 days, diff, restore
- Presentation mode: **F5**
- PDF export, student and teacher versions (page menu ⋯)
- Search inside page text (Ctrl+P)
- Light/dark theme and Roboto / Lexend / Serif font (Ctrl+,)

**Phase 1 — Foundation** (v0.1.0)

- Pages in a nested sidebar: create, rename, nest, reorder by dragging, favourites
- Emoji icons
- Trash: pages and their sub-pages go together, restore or delete forever,
  automatic clean-up after 30 days
- Quick find by title (Ctrl+P), ignoring accents
- Crash-safe storage in one SQLite file
- Daily and weekly backups
- Local usage log (page opens, time on page, edits), recorded from day one
  for the statistics page in phase 5
- Windows and Linux installers built automatically

Next: phase 4, importing the whole Notion workspace.

## Connecting Claude

1. Install the new version and open it.
2. Settings (Ctrl+,) → Claude → **Add to Claude desktop**.
3. Quit Claude desktop completely and open it again. "rodrigotion" appears in
   its list of connectors.
4. In Rubicon, open the page Claude may work in (e.g. "Claude's Page") and
   choose ⋯ → **Claude can edit**. Everything else stays read-only.

## Installing

Installers are on the repository's **Releases** page.

- **Ubuntu:** download the `.deb` and run
  `sudo apt install ./Rubicon-<version>-linux-amd64.deb`.
  Rubicon then appears in the app list.
- **Windows:** download and run `Rubicon-<version>-windows-setup.exe`.
  Windows may warn that the app is unrecognised (it isn't signed); choose
  "More info" → "Run anyway".

## Where the data lives

| System  | Folder                      |
|---------|-----------------------------|
| Linux   | `~/Rodrigotion`             |
| Windows | `C:\Users\<you>\Rodrigotion` |

```
Rodrigotion/
  workspace.db     pages, databases, history, usage log
  files/           images and audio (from phase 2)
  backups/         daily (14 kept) and weekly (13 kept) copies (pictures are
                   shared with files/, not copied again, so they take no extra space);
                   before-restore/ holds what was there before a restore
  settings.json    options; missing ones fall back to defaults
  claude-connector.json  how Claude's helper finds the running app (private)
  claude-bridge.cjs      the helper Claude desktop starts
```

**Export the whole workspace…** (same menu) saves everything as one .zip
wherever you like (a pendrive, Google Drive): the database, pictures and audio,
settings, and a readable Markdown copy of every page in `pages/`.
**Restore from an export…** brings one back: Rubicon restarts with it, and what
was there before is kept in `backups/before-restore/`. Exports stop at 4 GB.

To restore an automatic backup, close the app and copy the backup folder's
contents over the data folder. The workspace menu (click "Rubicon" at the top of the
sidebar) has "Back up now" and "Open data folder".

## Keyboard shortcuts

| Keys      | Does                 |
|-----------|----------------------|
| Ctrl+N    | New page             |
| Ctrl+P    | Find a page by title |
| Ctrl+\    | Show or hide sidebar |
| Ctrl+,    | Settings             |
| F5        | Presentation mode    |
| Alt+← / Alt+→ (or Ctrl+[ / Ctrl+], or the mouse's side buttons) | Back / forward through the pages visited |
| Ctrl-click / Shift-click in the sidebar | Select several pages (Delete moves them to the trash, with Undo) |

Pages with three or more headings show an outline at the right edge: point at
it for the list of headings, click one to jump there. Databases inside a page
fold away to their title (click ▸ beside it); a gallery view of a database uses
each page's cover.

The bottom right of each page shows how many words it has (and how many are
selected). The Trash panel has "Empty trash" to delete everything in it for good.
| Ctrl+.    | Same box, at the cursor |
| Right-click in text, or click on selected text | Formatting, turn into, colours |

## Development

Needs Node.js 22 or later.

```
npm install
npm run dev        # run the app with live reload (uses ~/Rodrigotion-dev)
npm run typecheck  # check types
npm test           # core tests
npm run build && npm run smoke   # click through the built app
npm run dist:linux # build the Linux installers into dist/
```

To publish a release: bump `version` in package.json, commit, then push a tag
such as `v0.2.0`. GitHub Actions builds both installers and attaches them to
the release.
