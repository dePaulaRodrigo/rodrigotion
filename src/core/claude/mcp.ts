// The Model Context Protocol, the language Claude's apps use to talk to
// connectors: JSON-RPC messages asking "what tools are there?" and "run this
// tool". Only the small part a tools-only connector needs is implemented.

import { INSTRUCTIONS, TOOLS, type ClaudeConnector } from './connector'

/** Protocol versions this connector understands, newest first. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

interface Request {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: Record<string, unknown>
}

type Response = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } }

export class McpServer {
  constructor(
    private connector: ClaudeConnector,
    private version: string
  ) {}

  /** Handles one message (or a batch). Returns null for notifications, which get no answer. */
  async handle(message: unknown): Promise<Response | Response[] | null> {
    if (Array.isArray(message)) {
      const answers = (await Promise.all(message.map((m) => this.one(m)))).filter((r): r is Response => r !== null)
      return answers.length ? answers : null
    }
    return this.one(message)
  }

  private async one(message: unknown): Promise<Response | null> {
    const req = (message ?? {}) as Request
    const isNotification = req.id === undefined
    const ok = (result: unknown): Response | null => (isNotification ? null : { jsonrpc: '2.0', id: req.id ?? null, result })
    const fail = (code: number, msg: string): Response | null => (isNotification ? null : { jsonrpc: '2.0', id: req.id ?? null, error: { code, message: msg } })
    if (typeof req.method !== 'string') return fail(-32600, 'Invalid request')
    switch (req.method) {
      case 'initialize': {
        const asked = typeof req.params?.protocolVersion === 'string' ? req.params.protocolVersion : VERSIONS[0]
        return ok({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'rodrigotion', title: 'Rodrigotion', version: this.version },
          instructions: INSTRUCTIONS
        })
      }
      case 'ping':
        return ok({})
      case 'tools/list':
        return ok({ tools: TOOLS })
      case 'tools/call': {
        const name = req.params?.name
        if (typeof name !== 'string') return fail(-32602, 'Missing tool name')
        if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`)
        const args = req.params?.arguments
        const r = await this.connector.call(name, args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {})
        return ok({ content: [{ type: 'text', text: r.text }], isError: !!r.isError })
      }
      case 'resources/list':
        return ok({ resources: [] })
      case 'prompts/list':
        return ok({ prompts: [] })
      default:
        if (req.method.startsWith('notifications/')) return null
        return fail(-32601, `Method not found: ${req.method}`)
    }
  }
}
