// Settings → Claude: turn the connector on or off, choose what Claude may do
// with pages that have no setting of their own, add Rodrigotion to Claude
// desktop, and see what Claude has done lately.

import { useEffect, useState } from 'react'
import type { ClaudeActivity, ClaudeStatus } from '@shared/types'
import { api, errorMessage } from '../api'
import { bridge } from '../bridge'
import { Eye, Pencil } from '../icons'

const TOOL_NAMES: Record<string, string> = {
  list_pages: 'Listed pages',
  search: 'Searched',
  read_page: 'Read',
  list_databases: 'Listed databases',
  query_database: 'Read database',
  create_page: 'Created page',
  write_page: 'Wrote',
  edit_blocks: 'Edited',
  update_page: 'Renamed',
  create_row: 'Added row',
  update_row: 'Updated row',
  trash_page: 'Moved to trash'
}

function when(ts: number): string {
  const d = new Date(ts)
  const today = new Date().toDateString() === d.toDateString()
  return today
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function ClaudeSettings({ onError }: { onError: (m: string) => void }): React.JSX.Element {
  const [status, setStatus] = useState<ClaudeStatus | null>(null)
  const [activity, setActivity] = useState<ClaudeActivity[]>([])
  const [showConfig, setShowConfig] = useState(false)

  const load = (): void => {
    api.claudeStatus().then(setStatus, (e) => onError(errorMessage(e)))
    api.claudeActivity(30).then(setActivity, () => undefined)
  }
  useEffect(load, [])

  const change = (patch: { enabled?: boolean; defaultAccess?: 'read' | 'write' }): void => {
    api.setClaudeSettings(patch).then(setStatus, (e) => onError(errorMessage(e)))
  }

  if (!status) return <section className="settings-group"><h3>Claude</h3></section>
  const snippet = JSON.stringify({ mcpServers: { rodrigotion: status.config } }, null, 2)

  return (
    <section className="settings-group claude-settings">
      <h3>Claude</h3>
      <label className="settings-check">
        <input type="checkbox" checked={status.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
        Let Claude use Rodrigotion {status.enabled && <span className="settings-faint">{status.running ? '(on)' : '(starting…)'}</span>}
      </label>

      <div className="settings-label">Pages without their own setting</div>
      <div className="choice-row">
        <button className={`choice${status.defaultAccess === 'read' ? ' selected' : ''}`} onClick={() => change({ defaultAccess: 'read' })}>
          <span className="choice-sample"><Eye size={20} strokeWidth={1.5} /></span>
          <span className="choice-label">Claude can only read</span>
        </button>
        <button className={`choice${status.defaultAccess === 'write' ? ' selected' : ''}`} onClick={() => change({ defaultAccess: 'write' })}>
          <span className="choice-sample"><Pencil size={20} strokeWidth={1.5} /></span>
          <span className="choice-label">Claude can edit</span>
        </button>
      </div>
      <p className="settings-note">
        To let Claude edit one area (for example a "Claude's Page"), open that page and choose ⋯ → Claude can edit. Pages inside it
        follow it. Every change Claude makes can be undone from ⋯ → Page history.
      </p>

      <div className="settings-label">Claude desktop</div>
      {status.installed ? (
        <p className="settings-ok">✓ Rodrigotion is in Claude desktop's settings. Restart Claude desktop if it doesn't list it yet.</p>
      ) : (
        <div className="settings-row">
          <button
            className="primary-button"
            onClick={() =>
              api.installInClaude().then(
                (s) => {
                  setStatus(s)
                  bridge.error('Added. Now quit Claude desktop completely and open it again.')
                },
                (e) => onError(errorMessage(e))
              )
            }
          >
            Add to Claude desktop
          </button>
          <button className="ghost-button" onClick={() => setShowConfig((v) => !v)}>
            {showConfig ? 'Hide' : 'Show'} the settings to add by hand
          </button>
        </div>
      )}
      {showConfig && (
        <>
          <p className="settings-note">
            In <code>{status.claudeConfigPath}</code>, add this inside <code>"mcpServers"</code>:
          </p>
          <pre className="settings-code">{snippet}</pre>
        </>
      )}

      <div className="settings-label">What Claude did lately</div>
      {activity.length === 0 ? (
        <p className="settings-note">Nothing yet.</p>
      ) : (
        <ul className="claude-activity">
          {activity.map((a, i) => (
            <li key={i} className={a.ok ? '' : 'refused'} title={a.summary}>
              <span className="claude-activity-time">{when(a.ts)}</span>
              <span className="claude-activity-what">
                {a.ok ? TOOL_NAMES[a.tool] ?? a.tool : 'Refused'}
                {a.pageTitle && (
                  <button className="link-button" onClick={() => a.pageId && bridge.open(a.pageId)}>
                    {a.pageTitle}
                  </button>
                )}
                <span className="claude-activity-detail">{a.summary}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
