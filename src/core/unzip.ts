// Unpacking a .zip from disk to a folder, one file at a time, so a large zip
// (a Notion export is often over half a gigabyte) never sits in memory whole.
// Reads the zip's table of contents (central directory, ZIP64 included), then
// each entry by its offset: works whatever wrote the zip.

import { closeSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inflateSync } from 'fflate'

/** Is this name inside the zip safe to write (no "..", no absolute path)? */
export function safeZipName(name: string): boolean {
  return !!name && !name.split('/').some((part) => part === '..') && !name.includes('\\') && !name.startsWith('/') && !/^[a-z]:/i.test(name)
}

interface Entry {
  name: string
  method: number
  compressed: number
  size: number
  offset: number
}

function read(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length)
  let got = 0
  while (got < length) {
    const n = readSync(fd, buf, got, length - got, position + got)
    if (n === 0) break
    got += n
  }
  return got === length ? buf : buf.subarray(0, got)
}

function entries(fd: number): Entry[] {
  const fileSize = fstatSync(fd).size
  // End of central directory: in the last 64 KB + 22 bytes.
  const tailLen = Math.min(fileSize, 65557)
  const tail = read(fd, fileSize - tailLen, tailLen)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error("This file isn't a zip (or it is damaged).")
  let count = tail.readUInt16LE(eocd + 10)
  let cdSize = tail.readUInt32LE(eocd + 12)
  let cdOffset = tail.readUInt32LE(eocd + 16)
  // ZIP64: the real numbers are in the ZIP64 end record.
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locAt = eocd - 20
    if (locAt >= 0 && tail.readUInt32LE(locAt) === 0x07064b50) {
      const recOffset = Number(tail.readBigUInt64LE(locAt + 8))
      const rec = read(fd, recOffset, 56)
      if (rec.readUInt32LE(0) === 0x06064b50) {
        count = Number(rec.readBigUInt64LE(32))
        cdSize = Number(rec.readBigUInt64LE(40))
        cdOffset = Number(rec.readBigUInt64LE(48))
      }
    }
  }
  const cd = read(fd, cdOffset, cdSize)
  const out: Entry[] = []
  let p = 0
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break
    const method = cd.readUInt16LE(p + 10)
    let compressed = cd.readUInt32LE(p + 20)
    let size = cd.readUInt32LE(p + 24)
    const nameLen = cd.readUInt16LE(p + 28)
    const extraLen = cd.readUInt16LE(p + 30)
    const commentLen = cd.readUInt16LE(p + 32)
    let offset = cd.readUInt32LE(p + 42)
    const rawName = cd.subarray(p + 46, p + 46 + nameLen)
    // Names are UTF-8 in practice (Notion, and every current zip tool).
    const name = rawName.toString('utf8')
    // ZIP64 extra field holds the sizes/offset that didn't fit.
    let e = p + 46 + nameLen
    const extraEnd = e + extraLen
    while (e + 4 <= extraEnd) {
      const id = cd.readUInt16LE(e)
      const len = cd.readUInt16LE(e + 2)
      if (id === 0x0001) {
        let q = e + 4
        if (size === 0xffffffff) (size = Number(cd.readBigUInt64LE(q))), (q += 8)
        if (compressed === 0xffffffff) (compressed = Number(cd.readBigUInt64LE(q))), (q += 8)
        if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(q))
      }
      e += 4 + len
    }
    out.push({ name, method, compressed, size, offset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/**
 * Writes the zip's files under `dest`. `accept` picks which names to keep
 * (all by default). Returns the names written.
 */
export function unzipFileTo(zipPath: string, dest: string, accept: (name: string) => boolean = () => true): string[] {
  const steps = unzipSteps(zipPath, dest, accept)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** The same, pausing between files so the app keeps answering the system. */
export async function unzipFileToAsync(
  zipPath: string,
  dest: string,
  accept: (name: string) => boolean = () => true,
  onProgress?: (done: number, total: number) => void
): Promise<string[]> {
  const steps = unzipSteps(zipPath, dest, accept)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
    if (r.value) onProgress?.(r.value.done, r.value.total)
    if (Date.now() - lastBreath >= 15) {
      await new Promise((resolve) => setImmediate(resolve))
      lastBreath = Date.now()
    }
  }
}
let lastBreath = 0

function* unzipSteps(zipPath: string, dest: string, accept: (name: string) => boolean): Generator<{ done: number; total: number } | void, string[]> {
  mkdirSync(dest, { recursive: true })
  const fd = openSync(zipPath, 'r')
  const written: string[] = []
  try {
    const list = entries(fd)
    let index = 0
    for (const entry of list) {
      index++
      const name = entry.name
      if (name.endsWith('/') || !safeZipName(name) || name.startsWith('__MACOSX/') || !accept(name)) continue
      // The local header repeats the name and has its own extra field: skip both.
      const local = read(fd, entry.offset, 30)
      if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) throw new Error(`The zip is damaged near "${name}".`)
      const dataAt = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
      const raw = read(fd, dataAt, entry.compressed)
      let data: Uint8Array
      if (entry.method === 0) data = raw
      else if (entry.method === 8) data = inflateSync(raw, entry.size ? { out: new Uint8Array(entry.size) } : undefined)
      else throw new Error(`"${name}" in the zip uses a packing method this app can't open (${entry.method}).`)
      const out = join(dest, ...name.split('/').filter(Boolean))
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, data)
      written.push(name)
      yield { done: index, total: list.length }
    }
  } finally {
    closeSync(fd)
  }
  return written
}

/** The names of the files in a zip (from its table of contents). */
export function listZip(zipPath: string): string[] {
  const fd = openSync(zipPath, 'r')
  try {
    return entries(fd)
      .map((e) => e.name)
      .filter((n) => !n.endsWith('/'))
  } finally {
    closeSync(fd)
  }
}
