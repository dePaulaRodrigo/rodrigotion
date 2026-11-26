// The property list under a database row's title (Level, Status, Students…),
// editable in place, as at the top of a Notion database page.

import { useCallback, useEffect, useState } from 'react'
import type { Database, DatabaseRow } from '@shared/types'
import { api, errorMessage } from '../api'
import { bridge, useDataVersion } from '../bridge'
import { Cell } from './Cell'
import { TypeIcon } from './model'

export function RowProperties({ pageId, onError }: { pageId: string; onError: (m: string) => void }): React.JSX.Element | null {
  const [data, setData] = useState<{ database: Database; row: DatabaseRow } | null>(null)
  const version = useDataVersion()
  const load = useCallback(() => {
    api.getRow(pageId).then(setData, (e) => onError(errorMessage(e)))
  }, [pageId, onError])
  useEffect(load, [load, version])
  if (!data) return null
  const props = data.database.properties.filter((p) => p.id !== 'title')
  if (props.length === 0) return null
  return (
    <div className="row-props">
      {props.map((p) => (
        <div key={p.id} className="row-prop">
          <span className="row-prop-name">
            <TypeIcon type={p.type} /> {p.name}
          </span>
          <Cell
            database={data.database}
            prop={p}
            row={data.row}
            place="page"
            onError={onError}
            onChanged={() => {
              load()
              bridge.dataChanged()
            }}
          />
        </div>
      ))}
    </div>
  )
}
