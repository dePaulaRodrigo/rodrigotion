// Images, audio and attachments live in the data folder's files/ directory.
// Each file is named after a fingerprint of its bytes (SHA-256), so the same
// image added twice is stored once, and history snapshots never copy files.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'

export const FILE_SCHEME = 'rodrigotion-file'
export const MAX_FILE_BYTES = 200 * 1024 * 1024

const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg']
const AUDIO = ['mp3', 'm4a', 'ogg', 'oga', 'wav', 'flac', 'aac', 'opus']
const VIDEO = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv']

export type FileKind = 'image' | 'audio' | 'file'

export interface StoredFile {
  /** Address the window uses to show or play the file. */
  url: string
  name: string
  bytes: number
  kind: FileKind
}

/** Stored names look like <64 hex chars>.<ext>; anything else is refused when serving. */
const STORED_NAME = /^[a-f0-9]{64}\.[a-z0-9]{1,8}$/

export class FileStore {
  constructor(private dir: string) {}

  store(originalName: string, data: Uint8Array): StoredFile {
    if (data.byteLength === 0) throw new Error('The file is empty.')
    if (data.byteLength > MAX_FILE_BYTES) throw new Error('Files over 200 MB are not stored.')
    const ext = (extname(originalName).slice(1) || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin'
    if (VIDEO.includes(ext)) {
      throw new Error('Video files are not stored in the app. Upload the video to YouTube and paste its link instead.')
    }
    const hash = createHash('sha256').update(data).digest('hex')
    const stored = `${hash}.${ext}`
    const path = join(this.dir, stored)
    if (!existsSync(path)) {
      const tmp = `${path}.partial`
      writeFileSync(tmp, data)
      renameSync(tmp, path)
    } else {
      // Stored again (a re-upload, a re-import): mark it as just used, so the
      // clean-up of unused files leaves it alone until its page is saved.
      const t = new Date()
      try {
        utimesSync(path, t, t)
      } catch {
        /* read-only: harmless */
      }
    }
    return { url: `${FILE_SCHEME}://file/${stored}`, name: originalName, bytes: data.byteLength, kind: kindOf(ext) }
  }

  /**
   * Deletes stored files whose names aren't in `used`, if last changed before
   * `olderThan` (a time). Returns how many went.
   */
  removeUnused(used: Set<string>, olderThan: number): number {
    if (!existsSync(this.dir)) return 0
    let removed = 0
    for (const name of readdirSync(this.dir)) {
      if (!STORED_NAME.test(name) || used.has(name)) continue
      const path = join(this.dir, name)
      try {
        const st = statSync(path)
        if (!st.isFile() || st.mtimeMs >= olderThan) continue
        unlinkSync(path)
        removed++
      } catch {
        /* gone already, or busy: try again next time */
      }
    }
    return removed
  }

  /** Disk path for a stored name, or null if the name is invalid or missing. */
  resolve(storedName: string): string | null {
    if (!STORED_NAME.test(storedName)) return null
    const path = join(this.dir, storedName)
    return existsSync(path) && statSync(path).isFile() ? path : null
  }
}

export function kindOf(ext: string): FileKind {
  if (IMAGE.includes(ext)) return 'image'
  if (AUDIO.includes(ext)) return 'audio'
  return 'file'
}
