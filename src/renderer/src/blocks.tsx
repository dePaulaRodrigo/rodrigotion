// Blocks Rodrigotion adds to BlockNote's built-in ones:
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
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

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
// or handed out; it would matter only if Rodrigotion were ever distributed.
export const schema = withMultiColumn(
  BlockNoteSchema.create({
    blockSpecs: {
      ...defaultBlockSpecs,
      callout: Callout(),
      embed: Embed(),
      teacherNote: TeacherNote()
    }
  })
)

/** Editor options that go with the schema. */
export const editorOptions = {
  dictionary: { ...coreEnglish, multi_column: columnLocales.en },
  dropCursor: multiColumnDropCursor
}

export type AppEditor = typeof schema.BlockNoteEditor

export function slashMenuItems(editor: AppEditor): DefaultReactSuggestionItem[] {
  const own: DefaultReactSuggestionItem[] = [
    {
      title: 'Callout',
      subtext: 'Make text stand out in a coloured box',
      aliases: ['callout', 'note', 'box', 'tip'],
      group: 'Basic blocks',
      icon: <span className="slash-icon">💡</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' })
    },
    {
      title: 'Teacher only',
      subtext: 'Notes and answer keys left out of the student PDF',
      aliases: ['teacher', 'answer', 'key', 'private', 'professor'],
      group: 'Basic blocks',
      icon: <span className="slash-icon">🍎</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'teacherNote' })
    },
    {
      title: 'YouTube / embed',
      subtext: 'Play a YouTube or Vimeo video inside the page',
      aliases: ['youtube', 'video', 'embed', 'vimeo', 'link'],
      group: 'Media',
      icon: <span className="slash-icon">▶️</span>,
      onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: 'embed' })
    }
  ]
  const defaults = [...getDefaultReactSlashMenuItems(editor), ...getMultiColumnSlashMenuItems(editor)]
  // Put each of ours after the last default item of the same group.
  const result = [...defaults]
  for (const item of own) {
    const lastOfGroup = result.map((d) => d.group).lastIndexOf(item.group)
    result.splice(lastOfGroup === -1 ? result.length : lastOfGroup + 1, 0, item)
  }
  return result
}
