#!/usr/bin/env node
// Rodrigotion's helper for Claude desktop.
//
// Claude desktop starts this program and talks to it through its input and
// output (one JSON message per line, the Model Context Protocol). The helper
// passes each message to the Rodrigotion app, which does the actual work.
// Claude desktop runs it with Rodrigotion's own executable in Node mode
// (ELECTRON_RUN_AS_NODE=1), so nothing else needs installing.
//
// If the app is closed, the helper still answers "which tools are there?"
// from claude-connector.json, and opens Rodrigotion when Claude uses a tool.
// Plain Node, no dependencies; anything written to stdout must be protocol.

'use strict'

const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { spawn } = require('node:child_process')

const DATA_DIR = process.env.RODRIGOTION_DATA_DIR || path.join(os.homedir(), 'Rodrigotion')
const INFO_FILE = path.join(DATA_DIR, 'claude-connector.json')
const START_WAIT_MS = 45000

function log(...args) {
  process.stderr.write(`[rodrigotion] ${args.join(' ')}\n`)
}

function readInfo() {
  try {
    return JSON.parse(fs.readFileSync(INFO_FILE, 'utf8'))
  } catch {
    return null
  }
}

function post(info, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body), 'utf8')
    const req = http.request(
      {
        host: '127.0.0.1',
        port: info.port,
        path: '/mcp',
        method: 'POST',
        timeout: timeoutMs,
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, Authorization: `Bearer ${info.token}` }
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode === 202 || text === '') return resolve(null)
          if (res.statusCode === 401) return reject(Object.assign(new Error('not allowed'), { code: 'STALE' }))
          try {
            resolve(JSON.parse(text))
          } catch {
            reject(new Error(`Bad answer from Rodrigotion (${res.statusCode}).`))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(Object.assign(new Error('Rodrigotion took too long to answer.'), { code: 'TIMEOUT' })))
    req.on('error', reject)
    req.end(data)
  })
}

/** The app's info, if it is running and answering. */
async function liveInfo() {
  const info = readInfo()
  if (!info || !info.port || !info.token) return null
  try {
    await post(info, { jsonrpc: '2.0', id: 0, method: 'ping' }, 3000)
    return info
  } catch {
    return null
  }
}

let starting = null
async function startApp() {
  if (starting) return starting
  starting = (async () => {
    const info = readInfo()
    if (!info || !info.launch || !info.launch.command) throw new Error('Open Rodrigotion once, then try again.')
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    log('starting', info.launch.command)
    const child = spawn(info.launch.command, info.launch.args || [], { detached: true, stdio: 'ignore', env })
    child.on('error', (e) => log('could not start:', e.message))
    child.unref()
    const until = Date.now() + START_WAIT_MS
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 700))
      const live = await liveInfo()
      if (live) return live
    }
    throw new Error('Rodrigotion did not start. Open it by hand and try again.')
  })()
  try {
    return await starting
  } finally {
    starting = null
  }
}

/** Answers that don't need the app (it may be closed). */
function localAnswer(msg) {
  const info = readInfo() || {}
  const id = msg.id
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params && msg.params.protocolVersion
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof asked === 'string' ? asked : '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'rodrigotion', title: 'Rodrigotion', version: info.version || '0' },
          instructions: info.instructions || ''
        }
      }
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} }
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: info.tools || [] } }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } }
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } }
    default:
      return undefined
  }
}

function toolError(id, text) {
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } }
}

async function handle(msg) {
  const isNotification = msg.id === undefined
  if (isNotification) return null // nothing the app needs to hear (initialized, cancelled…)
  const local = localAnswer(msg)
  let info = await liveInfo()
  if (!info) {
    if (local) return local
    if (msg.method !== 'tools/call') return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } }
    const saved = readInfo()
    if (saved && saved.enabled === false) return toolError(msg.id, "The Claude connector is turned off in Rodrigotion's settings (Settings → Claude).")
    try {
      info = await startApp()
    } catch (e) {
      return toolError(msg.id, e.message)
    }
  }
  try {
    return await post(info, msg, 120000)
  } catch (e) {
    if (local) return local
    return toolError(msg.id, `Couldn't reach Rodrigotion: ${e.message}`)
  }
}

function write(answer) {
  if (answer) process.stdout.write(JSON.stringify(answer) + '\n')
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
let chain = Promise.resolve()
rl.on('line', (line) => {
  if (!line.trim()) return
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  // One at a time, in order.
  chain = chain.then(async () => {
    if (Array.isArray(msg)) {
      const answers = (await Promise.all(msg.map((m) => handle(m).catch((e) => toolError(m && m.id, e.message))))).filter(Boolean)
      if (answers.length) write(answers)
    } else {
      write(await handle(msg).catch((e) => toolError(msg && msg.id, e.message)))
    }
  })
})
rl.on('close', () => chain.then(() => process.exit(0)))
