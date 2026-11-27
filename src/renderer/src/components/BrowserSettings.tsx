// Settings → Browser: Rodrigotion in a browser tab on this computer, mainly to
// share just that tab (with its sound) in Google Meet.

import { useEffect, useState } from 'react'
import type { BrowserAccess } from '@shared/types'
import { IN_BROWSER, api, errorMessage } from '../api'
import { bridge } from '../bridge'

export function BrowserSettings({ onError }: { onError: (m: string) => void }): React.JSX.Element {
  const [access, setAccess] = useState<BrowserAccess | null>(null)
  useEffect(() => {
    api.browserAccess().then(setAccess, (e) => onError(errorMessage(e)))
  }, [onError])

  if (IN_BROWSER) {
    return (
      <section className="settings-group">
        <h3>Browser</h3>
        <p className="settings-note">
          You are using Rodrigotion in the browser. It works while the app is open on this computer. To turn browser access off,
          use Settings in the app window.
        </p>
      </section>
    )
  }
  if (!access) return <section className="settings-group"><h3>Browser</h3></section>

  return (
    <section className="settings-group">
      <h3>Browser</h3>
      <label className="settings-check">
        <input
          type="checkbox"
          checked={access.enabled}
          onChange={(e) => api.setBrowserAccess(e.target.checked).then(setAccess, (err) => onError(errorMessage(err)))}
        />
        Use Rodrigotion in a browser tab on this computer
      </label>
      <p className="settings-note">
        For sharing a single tab in Google Meet (the tab's sound is shared too). Only this computer can open it, and only from
        the button below; changes show in the app and the tab alike. Use Chrome: it is the browser that shares single tabs.
      </p>
      {access.enabled && access.address && (
        <div className="settings-row">
          <button
            className="primary-button"
            onClick={() => api.openInBrowser().then(setAccess, (e) => onError(errorMessage(e)))}
          >
            Open in browser
          </button>
          <button
            className="ghost-button"
            title="For pasting into Chrome if another browser opened"
            onClick={() =>
              navigator.clipboard.writeText(access.url ?? '').then(
                () => bridge.error('Address copied. Paste it into Chrome; after that, a bookmark of ' + access.address + ' works.'),
                () => onError('Could not copy the address.')
              )
            }
          >
            Copy address
          </button>
        </div>
      )}
    </section>
  )
}
