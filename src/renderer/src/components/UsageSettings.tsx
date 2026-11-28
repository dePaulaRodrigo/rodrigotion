// Settings → Usage: open the dashboard, pause the usage log, or clear it.

import { useEffect, useState } from 'react'
import { api, errorMessage } from '../api'

export function UsageSettings({ onOpenDashboard, onError }: { onOpenDashboard: () => void; onError: (m: string) => void }): React.JSX.Element {
  const [recording, setRecording] = useState<boolean | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [cleared, setCleared] = useState(false)
  useEffect(() => {
    api.getSettings().then((s) => setRecording(s.stats.recording), (e) => onError(errorMessage(e)))
  }, [onError])

  return (
    <section className="settings-group">
      <h3>Usage</h3>
      <div className="settings-row">
        <button className="primary-button" onClick={onOpenDashboard}>
          Open usage dashboard
        </button>
      </div>
      <label className="settings-check" style={{ marginTop: 10 }}>
        <input
          type="checkbox"
          checked={recording ?? true}
          disabled={recording === null}
          onChange={(e) => api.setStatsRecording(e.target.checked).then((s) => setRecording(s.stats.recording), (err) => onError(errorMessage(err)))}
        />
        Record how I use Rodrigotion
      </label>
      <p className="settings-note">Kept on this computer only: pages opened, time on them, edits, presentations, exports. Nothing is sent anywhere.</p>
      <div className="settings-row" style={{ marginTop: 8 }}>
        {cleared ? (
          <span className="settings-note">Usage data cleared.</span>
        ) : confirmClear ? (
          <>
            <button
              className="ghost-button danger"
              onClick={() =>
                api.clearStats().then(
                  () => {
                    setCleared(true)
                    setConfirmClear(false)
                  },
                  (e) => onError(errorMessage(e))
                )
              }
            >
              Yes, delete all usage data
            </button>
            <button className="ghost-button" onClick={() => setConfirmClear(false)}>
              Keep it
            </button>
          </>
        ) : (
          <button className="ghost-button" onClick={() => setConfirmClear(true)}>
            Clear usage data…
          </button>
        )}
      </div>
    </section>
  )
}
