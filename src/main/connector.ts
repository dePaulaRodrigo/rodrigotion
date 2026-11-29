// Runs the Claude connector while the app is open.
//
// How Claude reaches it: Claude desktop starts a tiny helper program
// (claude-bridge.cjs, run by Rubicon's own executable in Node mode) and
// talks to it through its input and output. The helper passes each message
// to this server, which only listens on this computer (127.0.0.1) and only
// answers requests carrying the secret written in claude-connector.json in the
// data folder. When the app is closed, the helper still lists the tools (from
// that file) and opens Rubicon when Claude actually uses one.

import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { ipcMain, type BrowserWindow } from 'electron'
import type { ClaudeStatus } from '@shared/types'
import type { Workspace } from '@core/workspace'
import { ClaudeConnector, INSTRUCTIONS, TOOLS, type ConnectorHost } from '@core/claude/connector'
import { McpServer } from '@core/claude/mcp'
import type { Block } from '@core/claude/markdown'

export const SERVER_NAME = 'rodrigotion'
const MAX_BODY = 20 * 1024 * 1024

interface Options {
  ws: () => Workspace
  window: () => BrowserWindow | null
  version: string
  /** The bridge script shipped with the app. */
  bridgeSource: string
  /** How to start Rubicon from outside (the installed program). */
  launch: { command: string; args: string[] }
  /** Also told about Claude's changes (browser tabs). */
  onChanged?: (change: { pageIds: string[]; tree: boolean }) => void
}

export class Connector {
  private server: Server | null = null
  private token = randomBytes(24).toString('hex')
  private port: number | null = null
  private mcp: McpServer
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private nextId = 1
  /** One request at a time, so two of Claude's changes never interleave. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private o: Options) {
    const host: ConnectorHost = {
      markdownToBlocks: async (markdown) => (await this.ask('markdownToBlocks', markdown, 20_000)) as Block[],
      beforeWrite: async (pageIds) => {
        if (!this.o.window()) return
        await this.ask('flush', pageIds, 5_000).catch(() => undefined)
      },
      afterWrite: (change) => {
        this.o.window()?.webContents.send('claude-changed', change)
        this.o.onChanged?.(change)
      }
    }
    this.mcp = new McpServer(new ClaudeConnector(o.ws(), host), o.version)
    ipcMain.on('main-reply', (event, reply: { id: number; result?: unknown; error?: string }) => {
      if (event.sender !== this.o.window()?.webContents) return
      const p = this.pending.get(reply?.id)
      if (!p) return
      this.pending.delete(reply.id)
      clearTimeout(p.timer)
      if (reply.error) p.reject(new Error(reply.error))
      else p.resolve(reply.result)
    })
  }

  private get file(): string {
    return join(this.o.ws().dataDir, 'claude-connector.json')
  }

  get bridgePath(): string {
    return join(this.o.ws().dataDir, 'claude-bridge.cjs')
  }

  /** Asks the window to do something (convert Markdown, save the open page). */
  private ask(kind: string, payload: unknown, timeoutMs: number): Promise<unknown> {
    const win = this.o.window()
    if (!win || win.isDestroyed()) return Promise.reject(new Error("Rubicon's window is closed. Open the app and try again."))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Rubicon did not answer in time. Is the window busy?'))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      win.webContents.send('main-request', { id, kind, payload })
    })
  }

  async start(): Promise<void> {
    this.installBridge()
    this.repairClaudeEntry()
    if (!this.o.ws().settings.claude.enabled) {
      this.writeInfo()
      return
    }
    if (this.server) return
    const server = createServer((req, res) => {
      const send = (status: number, body: unknown): void => {
        const text = body === null ? '' : JSON.stringify(body)
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(text)
      }
      // Web pages can't reach it: no browser sends this header to another site without asking first.
      if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { error: 'Not allowed.' })
      if (req.headers.origin) return send(403, { error: 'Not allowed.' })
      if (req.method === 'GET' && req.url === '/health') return send(200, { ok: true, version: this.o.version })
      if (req.method !== 'POST' || req.url !== '/mcp') return send(404, { error: 'Not found.' })
      const chunks: Buffer[] = []
      let size = 0
      req.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) req.destroy()
        else chunks.push(c)
      })
      req.on('end', () => {
        let message: unknown
        try {
          message = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        }
        const run = this.queue.then(() => this.mcp.handle(message))
        this.queue = run.catch(() => undefined)
        run.then(
          (answer) => (answer === null ? send(202, null) : send(200, answer)),
          (e) => send(500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } })
        )
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
    this.server = server
    const addr = server.address()
    this.port = addr && typeof addr === 'object' ? addr.port : null
    this.writeInfo()
  }

  stop(): void {
    this.server?.close()
    this.server = null
    this.port = null
    try {
      this.writeInfo()
    } catch {
      /* the data folder may already be closed */
    }
  }

  async setEnabled(on: boolean): Promise<void> {
    if (on) await this.start()
    else this.stop()
  }

  /** What the helper needs: where to find the app, and the tools to list while it's closed. */
  private writeInfo(): void {
    const info = {
      note: 'Written by Rubicon for its Claude connector. Keep it private: the token lets programs on this computer use the connector.',
      port: this.port,
      token: this.port ? this.token : null,
      pid: process.pid,
      version: this.o.version,
      enabled: this.o.ws().settings.claude.enabled,
      launch: this.o.launch,
      instructions: INSTRUCTIONS,
      tools: TOOLS
    }
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(info, null, 1), { mode: 0o600 })
    renameSync(tmp, this.file)
    try {
      chmodSync(this.file, 0o600)
    } catch {
      /* Windows */
    }
  }

  /** Keeps a copy of the helper in the data folder, where its path never changes (AppImage, updates). */
  private installBridge(): void {
    const target = this.bridgePath
    const source = this.o.bridgeSource
    if (!existsSync(source)) return
    const fresh = readFileSync(source)
    if (existsSync(target) && readFileSync(target).equals(fresh)) return
    copyFileSync(source, target)
  }

  status(): ClaudeStatus {
    const s = this.o.ws().settings.claude
    const config = this.configEntry()
    const path = claudeConfigPath()
    let installed = false
    try {
      const existing = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, { args?: string[] }> }
      installed = !!existing.mcpServers?.[SERVER_NAME]?.args?.includes(this.bridgePath)
    } catch {
      installed = false
    }
    return { enabled: s.enabled, defaultAccess: s.defaultAccess, running: this.port !== null, config, claudeConfigPath: path, installed }
  }

  configEntry(): ClaudeStatus['config'] {
    return {
      command: this.o.launch.command,
      args: [this.bridgePath],
      env: { ELECTRON_RUN_AS_NODE: '1', RODRIGOTION_DATA_DIR: this.o.ws().dataDir }
    }
  }

  /**
   * If Claude desktop already lists this app but with an old program path (the
   * Linux install folder moved from /opt/Rodrigotion to /opt/Rubicon with the
   * rename), points it at the current one. Nothing else in the file changes.
   */
  private repairClaudeEntry(): void {
    const path = claudeConfigPath()
    try {
      if (!existsSync(path)) return
      const config = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, { command?: string; args?: string[] }> }
      const entry = config.mcpServers?.[SERVER_NAME]
      if (!entry || !entry.args?.includes(this.bridgePath)) return
      const want = this.configEntry()
      if (entry.command === want.command) return
      config.mcpServers![SERVER_NAME] = { ...entry, command: want.command }
      writeFileSync(path, JSON.stringify(config, null, 2) + '\n')
    } catch {
      // A broken settings file is left alone; Settings → Claude can reinstall.
    }
  }

  /** Adds Rubicon to Claude desktop's list of local connectors. Other entries are kept. */
  installInClaude(): ClaudeStatus {
    const path = claudeConfigPath()
    let config: Record<string, unknown> = {}
    if (existsSync(path)) {
      const raw = readFileSync(path, 'utf8')
      try {
        config = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {}
      } catch {
        throw new Error(`Claude's settings file isn't valid JSON, so it was left alone: ${path}`)
      }
      copyFileSync(path, `${path}.before-rodrigotion`)
    } else mkdirSync(dirname(path), { recursive: true })
    const servers = (config.mcpServers && typeof config.mcpServers === 'object' ? config.mcpServers : {}) as Record<string, unknown>
    config.mcpServers = { ...servers, [SERVER_NAME]: this.configEntry() }
    writeFileSync(path, JSON.stringify(config, null, 2) + '\n')
    return this.status()
  }
}

/** Where Claude desktop keeps its settings, on each system. */
export function claudeConfigPath(): string {
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Claude', 'claude_desktop_config.json')
}
