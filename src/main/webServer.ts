// Rodrigotion in a browser tab (for sharing one tab in Google Meet).
//
// A small web server on this computer only (127.0.0.1): it serves the same
// interface the window shows, answers the same requests (the list in
// src/shared/api.ts) and serves images and audio from the data folder.
//
// Safety: nothing outside this computer can reach it. Inside it, a web page
// from elsewhere can't use it either: every request needs a secret cookie
// that only the address from "Open in browser" sets (SameSite=Strict, so
// other sites' requests never carry it), the Host must be our own address
// (stops DNS-rebinding tricks), and API calls need a custom header and our
// own Origin (stops cross-site form posts).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { extname, join, normalize, sep } from 'node:path'
import { decodeWire, encodeWire } from '@shared/wire'

export const PREFERRED_PORT = 7417
const COOKIE = 'rodrigotion'
const MAX_BODY = 300 * 1024 * 1024 // a 200 MB file grows by a third as base64

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm'
}

export interface WebServerOptions {
  dataDir: string
  /** The built interface (out/renderer). */
  staticDir: string
  /** Answers one request from a tab; clientId says which tab. */
  call: (method: string, args: unknown[], clientId: string) => Promise<unknown>
  /** Path of a stored file (images, audio), or null. */
  resolveFile: (name: string) => string | null
}

export class WebServer {
  private server: Server | null = null
  private port = 0
  private readonly token: string
  private readonly clients = new Map<string, ServerResponse>()

  constructor(private o: WebServerOptions) {
    this.token = loadToken(o.dataDir)
  }

  get running(): boolean {
    return this.server !== null
  }

  /** The address that lets a browser in (sets the cookie, then shows the app). */
  get openUrl(): string | null {
    return this.server ? `${this.origin}/open?t=${this.token}` : null
  }

  /** The plain address, for bookmarks once the browser has been let in. */
  get origin(): string {
    return `http://127.0.0.1:${this.port}`
  }

  async start(): Promise<void> {
    if (this.server) return
    let lastError: unknown = null
    for (let port = PREFERRED_PORT; port < PREFERRED_PORT + 20; port++) {
      const server = createServer((req, res) => {
        this.handle(req, res).catch((err) => {
          console.error('Browser access:', err)
          if (!res.headersSent) send(res, 500, 'Something went wrong.')
          else res.end()
        })
      })
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(port, '127.0.0.1', () => resolve())
        })
        this.server = server
        this.port = port
        return
      } catch (err) {
        lastError = err
        server.close()
      }
    }
    throw lastError instanceof Error ? lastError : new Error('No free port for browser access.')
  }

  stop(): void {
    for (const res of this.clients.values()) res.end()
    this.clients.clear()
    this.server?.close()
    this.server = null
  }

  /** Tells every open tab (except `except`) about a change. */
  broadcast(event: string, data: unknown, except?: string): void {
    const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const [id, res] of this.clients) if (id !== except) res.write(text)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only our own address (127.0.0.1 or localhost, our port).
    const host = req.headers.host ?? ''
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return send(res, 403, 'Not allowed.')
    const url = new URL(req.url ?? '/', this.origin)

    if (url.pathname === '/open') {
      if (!this.sameToken(url.searchParams.get('t'))) return send(res, 403, 'This address has expired. Open Rodrigotion and choose "Open in browser" again.')
      res.writeHead(302, {
        'Set-Cookie': `${COOKIE}=${this.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
        Location: '/',
        'Cache-Control': 'no-store'
      })
      return void res.end()
    }

    if (!this.sameToken(cookieOf(req, COOKIE))) {
      return send(res, 401, 'To open Rodrigotion here, use "Open in browser" in the app (the menu under the name Rodrigotion).', 'text/plain; charset=utf-8')
    }

    if (url.pathname === '/api/events' && req.method === 'GET') return this.events(req, res, url)
    if (url.pathname.startsWith('/api/') && req.method === 'POST') return this.api(req, res, url)
    if (url.pathname.startsWith('/files/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const path = this.o.resolveFile(decodeURIComponent(url.pathname.slice('/files/'.length)))
      if (!path) return send(res, 404, 'Not found.')
      return serveFile(req, res, path, 'private, max-age=31536000, immutable')
    }
    if (req.method === 'GET' || req.method === 'HEAD') return this.static(req, res, url.pathname)
    send(res, 405, 'Not allowed.')
  }

  private async api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const origin = req.headers.origin
    if (req.headers['x-rodrigotion'] !== '1' || (origin !== undefined && origin !== this.origin && origin !== `http://localhost:${this.port}`)) {
      return send(res, 403, 'Not allowed.')
    }
    const method = url.pathname.slice('/api/'.length)
    const clientId = String(req.headers['x-rodrigotion-client'] ?? '')
    let args: unknown
    try {
      args = decodeWire(await readBody(req))
    } catch (err) {
      return send(res, 400, err instanceof Error ? err.message : 'Bad request.')
    }
    if (!Array.isArray(args)) return send(res, 400, 'Bad request.')
    let body: string
    try {
      body = encodeWire({ result: (await this.o.call(method, args, clientId)) ?? null })
    } catch (err) {
      body = encodeWire({ error: err instanceof Error ? err.message : String(err) })
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(body)
  }

  /** Server-sent events: news of changes made elsewhere (the window, another tab, Claude). */
  private events(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const id = url.searchParams.get('client') || randomBytes(8).toString('hex')
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
    res.write(': hello\n\n')
    this.clients.get(id)?.end()
    this.clients.set(id, res)
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
    req.on('close', () => {
      clearInterval(ping)
      if (this.clients.get(id) === res) this.clients.delete(id)
    })
  }

  private static(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const root = this.o.staticDir
    let rel: string
    try {
      rel = decodeURIComponent(pathname)
    } catch {
      return send(res, 400, 'Bad request.')
    }
    const full = normalize(join(root, rel === '/' ? 'index.html' : rel))
    if (full !== root && !full.startsWith(root.endsWith(sep) ? root : root + sep)) return send(res, 403, 'Not allowed.')
    if (!existsSync(full) || !statSync(full).isFile()) {
      // Unknown paths show the app (it decides what to open).
      return serveFile(req, res, join(root, 'index.html'), 'no-store')
    }
    serveFile(req, res, full, full.endsWith('index.html') ? 'no-store' : 'no-cache')
  }

  private sameToken(given: string | null | undefined): boolean {
    if (!given) return false
    const a = Buffer.from(given)
    const b = Buffer.from(this.token)
    return a.length === b.length && timingSafeEqual(a, b)
  }
}

/** The secret, kept in the data folder so bookmarks keep working after a restart. */
function loadToken(dataDir: string): string {
  const file = join(dataDir, 'browser-access.json')
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { token?: unknown }
    if (typeof stored.token === 'string' && /^[a-f0-9]{48}$/.test(stored.token)) return stored.token
  } catch {
    // none yet, or unreadable: make a new one
  }
  const token = randomBytes(24).toString('hex')
  writeFileSync(file, JSON.stringify({ token }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  return token
}

function cookieOf(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('Too large.'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function send(res: ServerResponse, status: number, text: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(text)
}

/** Sends a file; answers "Range" requests, which audio players need to seek. */
function serveFile(req: IncomingMessage, res: ServerResponse, path: string, cache: string): void {
  const size = statSync(path).size
  const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
  const headers: Record<string, string | number> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff'
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : size - 1
    start = Math.max(0, start)
    end = Math.min(size - 1, end)
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      return void res.end()
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 })
    if (req.method === 'HEAD') return void res.end()
    createReadStream(path, { start, end }).pipe(res)
    return
  }
  res.writeHead(200, { ...headers, 'Content-Length': size })
  if (req.method === 'HEAD') return void res.end()
  createReadStream(path).pipe(res)
}
