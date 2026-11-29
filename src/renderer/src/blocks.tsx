// Blocks Rubicon adds to BlockNote's built-in ones:
//  - callout:     icon + coloured box, as in Notion
//  - embed:       YouTube / Vimeo player, or a link card for anything else
//  - teacherNote: a box whose contents (including blocks nested inside it)
//                 are left out of the student PDF
// plus the slash-menu entries that insert them.

import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultProps,
  insertOrUpdateBlockForSlashMenu
} from '@blocknote/core'
import { en as coreEnglish } from '@blocknote/core/locales'
import {
  getMultiColumnSlashMenuItems,
  locales as columnLocales,
  multiColumnDropCursor,
  withMultiColumn
} from '@blocknote/xl-multi-column'
import { createReactBlockSpec, getDefaultReactSlashMenuItems, type DefaultReactSuggestionItem } from '@blocknote/react'
import { useEffect, useMemo, useState } from 'react'
import { bridge, useBridge } from './bridge'
import { displayTitle, fold } from './tree'
import QRCode from 'qrcode'
import { PageIcon } from './icons'
import { ArrowUpRight, FileSpreadsheet, FileSymlink, FileText, GraduationCap, Lightbulb, Link, SquarePlay, Table2, TableOfContents as TocIcon, type LucideIcon } from 'lucide-react'
import { DatabaseView } from './database/DatabaseView'
import { api } from './api'

// ---- callout -------------------------------------------------------------

const CALLOUT_ICONS = ['💡', '📌', '⚠️', '✅', '❗', '📝', '🎯', '🗣️', '🎧', '📖']

const Callout = createReactBlockSpec(
  {
    type: 'callout',
    propSchema: {
      textColor: defaultProps.textColor,
      backgroundColor: { default: 'gray' },
      icon: { default: '💡' }
    },
    content: 'inline'
  },
  {
    render: ({ block, editor, contentRef }) => {
      const [picking, setPicking] = useState(false)
      return (
        <div className="callout" data-background-color={block.props.backgroundColor}>
          <span className="callout-icon-wrap" contentEditable={false}>
            <button className="callout-icon" onClick={() => setPicking((p) => !p)}>
              {block.props.icon}
            </button>
            {picking && (
              <span className="callout-icons">
                {CALLOUT_ICONS.map((icon) => (
                  <button
                    key={icon}
                    onClick={() => {
                      editor.updateBlock(block, { props: { icon } })
                      setPicking(false)
                    }}
                  >
                    {icon}
                  </button>
                ))}
              </span>
            )}
          </span>
          <div className="callout-text" ref={contentRef} />
        </div>
      )
    }
  }
)

// ---- embed (YouTube and other links) ---------------------------------------

/** The embeddable player address for a YouTube or Vimeo link, or null. */
export function embedUrl(url: string): string | null {
  try {
    const u = new URL(url.trim())
    const host = u.hostname.replace(/^www\.|^m\./, '')
    let id: string | null = null
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0]
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v')
      else {
        const m = u.pathname.match(/^\/(embed|shorts|live)\/([^/?]+)/)
        if (m) id = m[2]
      }
    }
    if (id && /^[\w-]{6,20}$/.test(id)) {
      const start = u.searchParams.get('t') ?? u.searchParams.get('start')
      const seconds = start ? parseInt(start, 10) : 0
      return `https://www.youtube-nocookie.com/embed/${id}${seconds > 0 ? `?start=${seconds}` : ''}`
    }
    if (host === 'vimeo.com') {
      const m = u.pathname.match(/^\/(\d+)/)
      if (m) return `https://player.vimeo.com/video/${m[1]}`
    }
  } catch {
    /* not a URL */
  }
  return null
}

/** YouTube's thumbnail for a link (used by the PDF export), or null. */
export function youtubeThumbnail(url: string): string | null {
  const e = embedUrl(url)
  const m = e?.match(/youtube-nocookie\.com\/embed\/([\w-]+)/)
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null
}

/** What a video looks like on paper: thumbnail, the link, and a QR code to scan. */
function PrintedVideo({ url }: { url: string }): React.JSX.Element {
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 0, width: 160 }).then(setQr, () => setQr(null))
  }, [url])
  const thumb = youtubeThumbnail(url)
  return (
    <div className="embed-print">
      {thumb && <img className="embed-print-thumb" src={thumb} alt="" />}
      <div className="embed-print-text">
        <div className="embed-print-label">▶ Video</div>
        <a href={url}>{url}</a>
      </div>
      {qr && <img className="embed-print-qr" src={qr} alt="QR code" />}
    </div>
  )
}

const Embed = createReactBlockSpec(
  {
    type: 'embed',
    propSchema: { url: { default: '' }, caption: { default: '' } },
    content: 'none'
  },
  {
    render: ({ block, editor }) => {
      const [draft, setDraft] = useState('')
      const url = block.props.url
      if (!url) {
        return (
          <form
            className="embed-input"
            contentEditable={false}
            onSubmit={(e) => {
              e.preventDefault()
              if (draft.trim()) editor.updateBlock(block, { props: { url: draft.trim() } })
            }}
          >
            <span>▶</span>
            <input
              autoFocus
              placeholder="Paste a YouTube or other link, then Enter"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </form>
        )
      }
      const player = embedUrl(url)
      return (
        <div className="embed" contentEditable={false}>
          <PrintedVideo url={url} />
          {player ? (
            <div className="embed-frame">
              <iframe
                src={player}
                title="Video"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
          ) : (
            <a className="embed-link" href={url} target="_blank" rel="noreferrer">
              🔗 {url}
            </a>
          )}
          <div className="embed-meta">
            <a href={url} target="_blank" rel="noreferrer">
              {url}
            </a>
            <button onClick={() => editor.updateBlock(block, { props: { url: '' } })}>Change link</button>
          </div>
        </div>
      )
    }
  }
)

// ---- link to page ------------------------------------------------------------

const PageLink = createReactBlockSpec(
  {
    type: 'pageLink',
    propSchema: { pageId: { default: '' } },
    content: 'none'
  },
  {
    render: ({ block, editor }) => {
      const { pages } = useBridge()
      const [query, setQuery] = useState('')
      const target = pages.find((p) => p.id === block.props.pageId)
      const matches = useMemo(
        () => pages.filter((p) => fold(p.title).includes(fold(query))).slice(0, 8),
        [pages, query]
      )
      if (!block.props.pageId) {
        return (
          <div className="pagelink-picker" contentEditable={false}>
            <input
              autoFocus
              placeholder="Link to which page? Type to search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && matches[0]) editor.updateBlock(block, { props: { pageId: matches[0].id } })
                if (e.key === 'Escape') editor.removeBlocks([block])
              }}
            />
            {matches.map((p) => (
              <button key={p.id} onClick={() => editor.updateBlock(block, { props: { pageId: p.id } })}>
                <PageIcon icon={p.icon} /> {displayTitle(p.title)}
              </button>
            ))}
          </div>
        )
      }
      return (
        <button
          className={`pagelink${target ? '' : ' missing'}`}
          contentEditable={false}
          onClick={() => target && bridge.open(target.id)}
        >
          <span className="pagelink-icon"><PageIcon icon={target?.icon} /></span>
          <span className="pagelink-title">{target ? displayTitle(target.title) : 'Page in the trash or deleted'}</span>
        </button>
      )
    }
  }
)

// ---- inline database -------------------------------------------------------------

const InlineDatabase = createReactBlockSpec(
  // open: unfolded (false = only its title shows; new and imported ones start folded).
  { type: 'database', propSchema: { databaseId: { default: '' }, open: { default: false } }, content: 'none' },
  {
    render: ({ block, editor }) =>
      block.props.databaseId ? (
        <div className="db-block" contentEditable={false}>
          <DatabaseView
            databaseId={block.props.databaseId}
            inline
            onError={(m) => bridge.error(m)}
            onExportPdfs={(ids, variant) => bridge.exportPdfs(ids, variant)}
            collapsed={!block.props.open}
            onToggle={() => editor.updateBlock(block, { props: { open: !block.props.open } })}
          />
        </div>
      ) : (
        <div className="db-block empty-value">Database missing</div>
      )
  }
)

// ---- table of contents -------------------------------------------------------

const TableOfContents = createReactBlockSpec(
  { type: 'toc', propSchema: {}, content: 'none' },
  {
    render: ({ editor }) => {
      const read = (): { id: string; level: number; text: string }[] =>
        (editor.document as unknown as { id: string; type: string; props: unknown; content: unknown }[])
          .filter((b) => b.type === 'heading')
          .map((b) => ({
            id: b.id,
            level: (b.props as { level?: number }).level ?? 1,
            text: Array.isArray(b.content)
              ? (b.content as { text?: string }[]).map((c) => c.text ?? '').join('')
              : ''
          }))
      const [headings, setHeadings] = useState(read)
      useEffect(() => editor.onChange(() => setHeadings(read())), [editor])
      return (
        <nav className="toc" contentEditable={false}>
          {headings.length === 0 && <span className="toc-empty">Add headings to build the table of contents.</span>}
          {headings.map((h) => (
            <button
              key={h.id}
              className={`toc-item toc-${h.level}`}
              onClick={() =>
                document.querySelector(`[data-id="${h.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            >
              {h.text || 'Untitled heading'}
            </button>
          ))}
        </nav>
      )
    }
  }
)

// ---- teacher-only note -----------------------------------------------------

const TeacherNote = createReactBlockSpec(
  {
    type: 'teacherNote',
    propSchema: { textColor: defaultProps.textColor },
    content: 'inline'
  },
  {
    render: ({ contentRef }) => (
      <div className="teacher-note">
        <span className="teacher-note-label" contentEditable={false} title="Left out of the student PDF">
          🍎 Teacher only
        </span>
        <div className="teacher-note-text" ref={contentRef} />
      </div>
    )
  }
)

// ---- schema and slash menu -------------------------------------------------

// Columns (2 to 4, drag the border between them to resize) come from BlockNote's
// multi-column package. Its licence is GPL-3: fine for an app that isn't sold
// or handed out; it would matter only if Rubicon were ever distributed.
export const schema = withMultiColumn(
  BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      callout: Callout(),
      embed: Embed(),
      teacherNote: TeacherNote(),
      pageLink: PageLink(),
      toc: TableOfContents(),
      database: InlineDatabase()
    }
  })
)

/** Editor options that go with the schema. */
export const editorOptions = {
  dictionary: { ...coreEnglish, multi_column: columnLocales.en },
  // Notion's thin blue line where a dragged block will land (BlockNote's is a
  // thick pale bar). Rounded ends: .prosemirror-dropcursor-* in styles.css.
  dropCursor: { ...multiColumnDropCursor, width: 3, color: 'rgba(35, 131, 226, 0.6)' }
}

export type AppEditor = typeof schema.BlockNoteEditor

/**
 * Notion's names and shortcuts for BlockNote's built-in items, keyed by
 * BlockNote's English title. A null name hides the item.
 */
const NOTION_NAMES: Record<string, { title: string | null; aliases: string[] }> = {
  Paragraph: { title: 'Text', aliases: ['text', 'plain', 'paragraph', 'p'] },
  'Heading 1': { title: 'Heading 1', aliases: ['h1', '#', 'title', 'big'] },
  'Heading 2': { title: 'Heading 2', aliases: ['h2', '##', 'subtitle', 'medium'] },
  'Heading 3': { title: 'Heading 3', aliases: ['h3', '###', 'small'] },
  'Heading 4': { title: null, aliases: [] },
  'Heading 5': { title: null, aliases: [] },
  'Heading 6': { title: null, aliases: [] },
  'Toggle Heading 1': { title: 'Toggle heading 1', aliases: ['th1', 'toggle h1', 'toggleheading'] },
  'Toggle Heading 2': { title: 'Toggle heading 2', aliases: ['th2', 'toggle h2', 'toggleheading'] },
  'Toggle Heading 3': { title: 'Toggle heading 3', aliases: ['th3', 'toggle h3', 'toggleheading'] },
  'Bullet List': { title: 'Bulleted list', aliases: ['bullet', 'bulleted', 'ul', '-', 'list'] },
  'Numbered List': { title: 'Numbered list', aliases: ['numbered', 'num', 'ol', '1.', 'list'] },
  'Check List': { title: 'To-do list', aliases: ['todo', 'to-do', 'checkbox', 'check', '[]', 'task'] },
  'Toggle List': { title: 'Toggle list', aliases: ['toggle', '>', 'collapse', 'details'] },
  Quote: { title: 'Quote', aliases: ['quote', '"', 'citation', 'blockquote'] },
  Divider: { title: 'Divider', aliases: ['divider', 'div', 'hr', '---', 'line', 'separator'] },
  Table: { title: 'Table', aliases: ['table', 'tab', 'grid', 'simple table'] },
  'Code Block': { title: 'Code', aliases: ['code', 'codeblock', '```'] },
  Image: { title: 'Image', aliases: ['image', 'img', 'picture', 'photo', 'jpg', 'png'] },
  Video: { title: null, aliases: [] }, // video files aren't stored; "Video" below embeds a link
  Audio: { title: 'Audio', aliases: ['audio', 'sound', 'mp3', 'listening'] },
  File: { title: 'File', aliases: ['file', 'attachment', 'upload', 'pdf'] },
  Emoji: { title: 'Emoji', aliases: ['emoji', 'emoticon', ':'] },
  'Page Break': { title: 'Page break (PDF)', aliases: ['page break', 'break', 'pdf'] }
}

const COLORS: [string, string][] = [
  ['default', 'Default'],
  ['gray', 'Gray'],
  ['brown', 'Brown'],
  ['orange', 'Orange'],
  ['yellow', 'Yellow'],
  ['green', 'Green'],
  ['blue', 'Blue'],
  ['purple', 'Purple'],
  ['pink', 'Pink'],
  ['red', 'Red']
]

export function slashMenuItems(editor: AppEditor): DefaultReactSuggestionItem[] {
  const current = (): ReturnType<AppEditor['getTextCursorPosition']>['block'] => editor.getTextCursorPosition().block
  // Drawn line icons, the same size as BlockNote's own ones in this menu.
  const icon = (Icon: LucideIcon): React.JSX.Element => <Icon size={18} strokeWidth={1.75} />

  // Built-in items, renamed to Notion's names.
  const builtIn = [...getDefaultReactSlashMenuItems(editor), ...getMultiColumnSlashMenuItems(editor)].flatMap((item) => {
    const columns = item.title.match(/^(Two|Three|Four) Columns?$/i)
    if (columns) {
      const n = { two: 2, three: 3, four: 4 }[columns[1].toLowerCase() as 'two' | 'three' | 'four']
      return [{ ...item, title: `${n} columns`, aliases: ['col', 'columns', `${n}col`, `${n} col`] }]
    }
    const notion = NOTION_NAMES[item.title]
    if (!notion) return [item]
    if (notion.title === null) return []
    return [{ ...item, title: notion.title, aliases: [...notion.aliases, ...(item.aliases ?? [])] }]
  })

  const own: DefaultReactSuggestionItem[] = [
    {
      title: 'Page',
      subtext: 'Create a page inside this one',
      aliases: ['page', 'subpage', 'new page'],
      group: 'Basic blocks',
      icon: icon(FileText),
      onItemClick: () => {
        const parent = bridge.get().currentPageId
        void bridge.createPage(parent).then((id) => {
          if (!id) return
          insertOrUpdateBlockForSlashMenu(editor, { type: 'pageLink', props: { pageId: id } })
          bridge.open(id)
        })
      }
    },
    {
      title: 'Link to page',
      subtext: 'Link to an existing page',
      aliases: ['link', 'link to page', 'page link', 'mention page'],
      group: 'Basic blocks',
      icon: icon(FileSymlink),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'pageLink' })
    },
    {
      title: 'Database - Inline',
      subtext: 'A table or gallery of pages, inside this page',
      aliases: ['database', 'db', 'table view', 'inline', 'gallery', 'database inline'],
      group: 'Database',
      icon: icon(Table2),
      onItemClick: () => {
        const host = bridge.get().currentPageId
        if (!host) return
        void api.createDatabase(host, true, '').then(
          (d) => insertOrUpdateBlockForSlashMenu(editor, { type: 'database', props: { databaseId: d.id, open: true } }),
          (e) => bridge.error(String(e))
        )
      }
    },
    {
      title: 'Database - Full page',
      subtext: 'A database on its own page, inside this one',
      aliases: ['database', 'db', 'full page', 'database full page'],
      group: 'Database',
      icon: icon(FileSpreadsheet),
      onItemClick: () => {
        const host = bridge.get().currentPageId
        void api.createDatabase(host, false, '').then(
          (d) => {
            insertOrUpdateBlockForSlashMenu(editor, { type: 'pageLink', props: { pageId: d.pageId } })
            bridge.dataChanged()
            bridge.open(d.pageId)
          },
          (e) => bridge.error(String(e))
        )
      }
    },
    {
      title: 'Callout',
      subtext: 'Make writing stand out',
      aliases: ['callout', 'note', 'box', 'tip', 'aside'],
      group: 'Basic blocks',
      icon: icon(Lightbulb),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' })
    },
    {
      title: 'Teacher only',
      subtext: 'Hidden when presenting and in the student PDF',
      aliases: ['teacher', 'answer', 'key', 'private', 'professor'],
      group: 'Basic blocks',
      icon: icon(GraduationCap),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'teacherNote' })
    },
    {
      title: 'Table of contents',
      subtext: 'Show an outline of the headings',
      aliases: ['toc', 'table of contents', 'outline', 'index'],
      group: 'Advanced',
      icon: icon(TocIcon),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'toc' })
    },
    {
      title: 'Video',
      subtext: 'Embed a YouTube or Vimeo link',
      aliases: ['video', 'youtube', 'vimeo', 'yt'],
      group: 'Media',
      icon: icon(SquarePlay),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' })
    },
    {
      title: 'Embed',
      subtext: 'Embed a link',
      aliases: ['embed', 'link', 'iframe'],
      group: 'Media',
      icon: icon(Link),
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' })
    }
  ]

  // Notion's /red, /blue background, ...: colour the current block.
  const colors: DefaultReactSuggestionItem[] = COLORS.flatMap(([value, name]) => [
    {
      title: name,
      subtext: value === 'default' ? 'Default text colour' : `${name} text`,
      aliases: [`${name.toLowerCase()} text`, 'color', 'colour'],
      group: 'Color',
      icon: <span className="slash-icon slash-color" data-text-color={value}>A</span>,
      onItemClick: () => editor.updateBlock(current(), { props: { textColor: value } } as never)
    },
    {
      title: value === 'default' ? 'Default background' : `${name} background`,
      subtext: value === 'default' ? 'No background' : `${name} background`,
      aliases: ['background', 'highlight', 'bg', 'color', 'colour'],
      group: 'Color',
      icon: <span className="slash-icon slash-color" data-background-color={value}>A</span>,
      onItemClick: () => editor.updateBlock(current(), { props: { backgroundColor: value } } as never)
    }
  ])

  const result = [...builtIn]
  for (const item of own) {
    const lastOfGroup = result.map((d) => d.group).lastIndexOf(item.group)
    result.splice(lastOfGroup === -1 ? result.length : lastOfGroup + 1, 0, item)
  }
  return [...result, ...colors]
}

/**
 * "Linked view": an existing database shown in this page, as in Notion. Listed
 * only once something is typed after "/" (e.g. "/linked" or "/2026"), so a
 * workspace with many databases doesn't crowd the menu.
 */
export async function linkedViewItems(editor: AppEditor, query: string): Promise<DefaultReactSuggestionItem[]> {
  if (!query.trim()) return []
  const databases = await api.listDatabases().catch(() => [])
  return databases.map((d) => ({
    title: `Linked view: ${d.title || 'Untitled database'}`,
    subtext: d.inline ? 'Shows this database here too' : 'Shows this database here, among the text',
    aliases: ['linked', 'linked view', 'view', 'link database', ...(d.title ? [d.title.toLowerCase()] : [])],
    group: 'Linked view of a database',
    icon: <ArrowUpRight size={18} strokeWidth={1.75} />,
    onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'database', props: { databaseId: d.id, open: true } })
  }))
}
