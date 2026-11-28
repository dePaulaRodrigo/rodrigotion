// Opens the workspace database and brings its tables up to date.
// Uses the SQLite built into Node/Electron (node:sqlite), so there is no
// native module to compile for each platform.

import { DatabaseSync } from 'node:sqlite'

/**
 * Each entry upgrades the database by one version. Never edit an entry that
 * has shipped: add a new one at the end instead.
 */
const MIGRATIONS: string[] = [
  // 1: pages, events, daily totals
  `
  CREATE TABLE pages (
    id            TEXT PRIMARY KEY,
    parent_id     TEXT,
    title         TEXT NOT NULL DEFAULT '',
    icon          TEXT,
    cover         TEXT,
    content       TEXT,
    position      REAL NOT NULL,
    favorite      INTEGER NOT NULL DEFAULT 0,
    claude_access TEXT NOT NULL DEFAULT 'inherit',
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    trashed_at    INTEGER,
    trash_root    TEXT
  );
  CREATE INDEX pages_parent ON pages(parent_id, position);
  CREATE INDEX pages_trash ON pages(trash_root);

  CREATE TABLE events (
    id      INTEGER PRIMARY KEY,
    ts      INTEGER NOT NULL,
    type    TEXT NOT NULL,
    page_id TEXT,
    actor   TEXT NOT NULL DEFAULT 'user',
    data    TEXT
  );
  CREATE INDEX events_ts ON events(ts);
  CREATE INDEX events_page ON events(page_id, ts);

  -- Kept forever, after raw events older than the retention period are removed.
  CREATE TABLE event_daily (
    day      TEXT NOT NULL,
    type     TEXT NOT NULL,
    page_id  TEXT NOT NULL DEFAULT '',
    count    INTEGER NOT NULL,
    total_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, type, page_id)
  );
  `,
  // 2: plain text of each page, for search and statistics
  `
  ALTER TABLE pages ADD COLUMN page_text TEXT NOT NULL DEFAULT '';
  ALTER TABLE pages ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
  `,
  // 3: 30-day change history (see history.ts)
  `
  CREATE TABLE page_history (
    id      INTEGER PRIMARY KEY,
    page_id TEXT NOT NULL,
    ts      INTEGER NOT NULL,
    actor   TEXT NOT NULL,
    reason  TEXT NOT NULL,
    title   TEXT NOT NULL,
    icon    TEXT,
    content TEXT
  );
  CREATE INDEX page_history_page ON page_history(page_id, ts);
  -- Entries can't be changed once written; only the clean-up deletes them.
  CREATE TRIGGER page_history_no_update BEFORE UPDATE ON page_history
  BEGIN SELECT RAISE(ABORT, 'History entries cannot be changed.'); END;
  `,
  // 4: databases (phase 3). Rows and templates are ordinary pages with database_id set.
  `
  CREATE TABLE databases (
    id                  TEXT PRIMARY KEY,
    page_id             TEXT NOT NULL,
    inline              INTEGER NOT NULL,
    title               TEXT NOT NULL DEFAULT '',
    properties          TEXT NOT NULL,
    views               TEXT NOT NULL,
    default_template_id TEXT,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
  );
  CREATE INDEX databases_page ON databases(page_id);
  ALTER TABLE pages ADD COLUMN kind TEXT NOT NULL DEFAULT 'page';
  ALTER TABLE pages ADD COLUMN database_id TEXT;
  ALTER TABLE pages ADD COLUMN props TEXT;
  ALTER TABLE pages ADD COLUMN is_template INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX pages_database ON pages(database_id, position);
  ALTER TABLE page_history ADD COLUMN props TEXT;
  `,
  // 5: where a page's cover picture sits (0 = its top shown, 100 = its bottom).
  `
  ALTER TABLE pages ADD COLUMN cover_y REAL NOT NULL DEFAULT 50;
  `
]

export const SCHEMA_VERSION = MIGRATIONS.length

export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  // WAL + FULL sync: every committed change is on disk before the call returns,
  // so a power cut can't lose or corrupt a saved edit.
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = FULL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 5000')
  migrate(db)
  return db
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  const current = row.user_version
  if (current > SCHEMA_VERSION) {
    throw new Error(
      `This workspace was saved by a newer version of Rodrigotion (schema ${current}, this app knows ${SCHEMA_VERSION}). Update the app.`
    )
  }
  for (let v = current; v < SCHEMA_VERSION; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}

/** Runs `fn` inside a transaction: either all of its writes happen or none do. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
