import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Zip, ZipDeflate, ZipPassThrough, strToU8, zipSync } from 'fflate'
import { unzipFileTo } from '@core/unzip'
import { filesInZip, bytesOf } from '@core/importer'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rubicon-unzip-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('unzipping from disk', () => {
  it('reads a ZIP64 zip written by another tool, with non-English names', () => {
    const out = join(dir, 'out')
    const names = unzipFileTo(join(__dirname, 'fixtures', 'zip64.zip'), out)
    expect(names).toHaveLength(2)
    const html = readFileSync(join(out, 'Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50', 'Ana 11111111111111111111111111111111.html'), 'utf8')
    expect(html).toBe('<p>Ana — olá</p>')
    expect(readFileSync(join(out, 'Export-4fec7b7f-87e8-4c49-9e02-5ac6d7576c50', 'attachments', 'a', 'pic.png')).length).toBe(5004)
  })

  it('reads a zip whose sizes come after the data (streamed writers)', () => {
    const chunks: Uint8Array[] = []
    const zip = new Zip((err, chunk) => {
      if (err) throw err
      chunks.push(chunk)
    })
    const a = new ZipDeflate('a/page.html', { level: 6 })
    zip.add(a)
    a.push(strToU8('<p>hello</p>'), true)
    const b = new ZipPassThrough('a/pic.png')
    zip.add(b)
    b.push(new Uint8Array([1, 2, 3, 4, 5]), true)
    zip.end()
    const path = join(dir, 'streamed.zip')
    writeFileSync(path, Buffer.concat(chunks))
    unzipFileTo(path, join(dir, 'out'))
    expect(readFileSync(join(dir, 'out', 'a', 'page.html'), 'utf8')).toBe('<p>hello</p>')
    expect([...readFileSync(join(dir, 'out', 'a', 'pic.png'))]).toEqual([1, 2, 3, 4, 5])
  })

  it('never writes outside the folder, and opens zips inside the zip', async () => {
    const inner = zipSync({ 'Lesson.md': strToU8('# Lesson') })
    const path = join(dir, 'outer.zip')
    writeFileSync(path, zipSync({ '../evil.txt': strToU8('x'), 'Export-Part-1.zip': inner, 'ok.md': strToU8('# ok') }))
    const files = await filesInZip(path, join(dir, 'out'))
    expect(existsSync(join(dir, 'evil.txt'))).toBe(false)
    expect(files.map((f) => f.path).sort()).toEqual(['Export-Part-1/Lesson.md', 'ok.md'])
    expect(new TextDecoder().decode(bytesOf(files.find((f) => f.path === 'ok.md')!))).toBe('# ok')
  })
})
