import type { PuresoftUserClient, UserClientOptions } from '../vendor/chat-core/sdk/user.ts'
import { DirectChatBackend, type ChatBackend } from './broker.ts'
import type { ChatEventQueue } from './event-queue.ts'
import type { SecureDataStore } from './secure-store.ts'
import {
  CHAT_METHODS,
  EVENTS_RESOURCE_URI,
  EXTENSION_VERSION,
  GET_BROKER_INFO_TOOL,
  POLL_EVENTS_TOOL,
  PROBE_PUSH_TOOL,
  SERVER_NAME,
  SET_VISIBILITY_TOOL,
  UI_RESOURCE_MIME,
  UI_RESOURCE_URI,
  fromMcpToolName,
  toMcpToolName,
  type ChatMethod,
  type JsonRpcError,
  type JsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcSuccess,
  type ToolEnvelope,
} from './types.ts'

export interface WorkspaceContext {
  displayName?: string
  branch?: string
}

export interface McpChatServerOptions {
  backend?: ChatBackend
  store?: SecureDataStore
  loadAppHtml: () => Promise<string> | string
  sendNotification: (notification: JsonRpcNotification) => void
  readWorkspaceContext?: () => Promise<WorkspaceContext | null>
  createUserClient?: (options: UserClientOptions) => PuresoftUserClient
  log?: (message: string) => void
  eventCoalesceMs?: number
}

const DEFAULT_MCP_PROTOCOL_VERSION = '2025-11-25'

function jsonRpcOk(id: string | number, result: unknown): JsonRpcSuccess {
  return { jsonrpc: '2.0', id, result }
}

function jsonRpcError(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcError {
  return {
    jsonrpc: '2.0',
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  }
}

function toolResult(envelope: ToolEnvelope, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(envelope) }],
  }
}

export class McpChatServer {
  private readonly backend: ChatBackend
  private readonly directBackend?: DirectChatBackend
  private readonly loadAppHtml: () => Promise<string> | string
  private readonly sendNotification: (notification: JsonRpcNotification) => void
  private readonly readWorkspaceContext?: () => Promise<WorkspaceContext | null>
  private readonly log: (message: string) => void
  private unsubscribeEvents?: () => Promise<void>
  private closed = false

  constructor(options: McpChatServerOptions) {
    this.loadAppHtml = options.loadAppHtml
    this.sendNotification = options.sendNotification
    this.readWorkspaceContext = options.readWorkspaceContext
    this.log = options.log ?? (() => {})

    if (options.backend) {
      this.backend = options.backend
      if (options.backend instanceof DirectChatBackend) {
        this.directBackend = options.backend
      }
    } else if (options.store) {
      const direct = new DirectChatBackend({
        store: options.store,
        createUserClient: options.createUserClient,
        readWorkspaceContext: options.readWorkspaceContext,
        eventCoalesceMs: options.eventCoalesceMs ?? 16,
        log: this.log,
      })
      this.backend = direct
      this.directBackend = direct
    } else {
      throw new Error('McpChatServer requires either backend or store')
    }
  }

  get eventQueue(): ChatEventQueue {
    if (!this.directBackend) {
      throw new Error('eventQueue is only directly accessible in direct backend mode')
    }
    return this.directBackend.eventQueue
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.unsubscribeEvents) {
      const unsub = this.unsubscribeEvents
      this.unsubscribeEvents = undefined
      await unsub().catch(() => {})
    }
    await this.backend.close()
  }

  private async ensureSubscribed(): Promise<void> {
    if (this.unsubscribeEvents || this.closed) return
    this.unsubscribeEvents = await this.backend.subscribeEvents(() => {
      if (this.closed) return
      this.sendNotification({
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: { uri: EVENTS_RESOURCE_URI },
      })
    })
  }

  async handleMessage(raw: unknown): Promise<JsonRpcSuccess | JsonRpcError | null> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return jsonRpcError(null, -32600, 'Invalid Request')
    }
    const msg = raw as Partial<JsonRpcRequest>
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return jsonRpcError(msg.id ?? null, -32600, 'Invalid JSON-RPC 2.0 message')
    }
    // Notifications have no id and expect no reply.
    if (msg.id === undefined || msg.id === null) {
      return null
    }
    const id = msg.id
    const params = (msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params))
      ? msg.params as Record<string, unknown>
      : {}

    try {
      switch (msg.method) {
        case 'initialize': {
          const requestedVersion = typeof params.protocolVersion === 'string' && params.protocolVersion.trim()
            ? params.protocolVersion
            : DEFAULT_MCP_PROTOCOL_VERSION
          return jsonRpcOk(id, {
            protocolVersion: requestedVersion,
            capabilities: {
              tools: {},
              resources: { subscribe: true },
            },
            serverInfo: {
              name: SERVER_NAME,
              version: EXTENSION_VERSION,
            },
          })
        }

        case 'ping':
          return jsonRpcOk(id, {})

        case 'resources/list':
          return jsonRpcOk(id, {
            resources: [
              {
                uri: UI_RESOURCE_URI,
                name: 'Puresoft Chat UI',
                description: 'Puresoft Chat MCP App panel',
                mimeType: UI_RESOURCE_MIME,
              },
              {
                uri: EVENTS_RESOURCE_URI,
                name: 'Puresoft Chat Events',
                description: 'Incremental real-time Puresoft Chat event stream',
                mimeType: 'application/json',
              },
            ],
          })

        case 'resources/templates/list':
          return jsonRpcOk(id, { resourceTemplates: [] })

        case 'resources/read': {
          const uri = typeof params.uri === 'string' ? params.uri : ''
          if (uri === UI_RESOURCE_URI) {
            const html = await this.loadAppHtml()
            return jsonRpcOk(id, {
              contents: [
                {
                  uri: UI_RESOURCE_URI,
                  mimeType: UI_RESOURCE_MIME,
                  text: html,
                  _meta: {
                    ui: {
                      permissions: {
                        clipboardWrite: {},
                      },
                    },
                  },
                },
              ],
            })
          }
          if (uri === EVENTS_RESOURCE_URI) {
            const polled = await this.backend.pollEvents(0)
            return jsonRpcOk(id, {
              contents: [
                {
                  uri: EVENTS_RESOURCE_URI,
                  mimeType: 'application/json',
                  text: JSON.stringify(polled),
                },
              ],
            })
          }
          return jsonRpcError(id, -32002, `Resource not found: ${uri}`)
        }

        case 'resources/subscribe': {
          const uri = typeof params.uri === 'string' ? params.uri : ''
          if (uri !== EVENTS_RESOURCE_URI) {
            return jsonRpcError(id, -32002, `Unsupported subscription URI: ${uri}`)
          }
          await this.ensureSubscribed()
          return jsonRpcOk(id, {})
        }

        case 'resources/unsubscribe': {
          const uri = typeof params.uri === 'string' ? params.uri : ''
          if (uri === EVENTS_RESOURCE_URI && this.unsubscribeEvents) {
            const unsub = this.unsubscribeEvents
            this.unsubscribeEvents = undefined
            await unsub().catch(() => {})
            await this.backend.setVisibility(false).catch(() => {})
          }
          return jsonRpcOk(id, {})
        }

        case 'tools/list': {
          const tools = [
            ...CHAT_METHODS.map(method => ({
              name: toMcpToolName(method),
              description: `Internal Puresoft Chat UI RPC (${method})`,
              inputSchema: { type: 'object', additionalProperties: true },
              _meta: { ui: { visibility: ['app'] } },
            })),
            {
              name: POLL_EVENTS_TOOL,
              description: 'Drain incremental Puresoft Chat events since cursor',
              inputSchema: {
                type: 'object',
                properties: {
                  afterSeq: { type: 'number', minimum: 0 },
                  epoch: { type: 'string' },
                },
                additionalProperties: false,
              },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: SET_VISIBILITY_TOOL,
              description: 'Report Puresoft Chat panel visibility to local broker for background notification suppression',
              inputSchema: {
                type: 'object',
                properties: {
                  visible: { type: 'boolean' },
                  activeConversationId: { type: 'string' },
                },
                required: ['visible'],
                additionalProperties: false,
              },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: GET_BROKER_INFO_TOOL,
              description: 'Inspect local Puresoft Chat broker status and shared instance identity',
              inputSchema: { type: 'object', additionalProperties: false },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: PROBE_PUSH_TOOL,
              description: 'Emit a benign state event on the local broker to verify end-to-end resource push delivery',
              inputSchema: { type: 'object', additionalProperties: false },
              _meta: { ui: { visibility: ['app'] } },
            },
          ]
          return jsonRpcOk(id, { tools })
        }

        case 'tools/call': {
          const name = typeof params.name === 'string' ? params.name : ''
          const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
            ? params.arguments as Record<string, unknown>
            : {}

          if (name === POLL_EVENTS_TOOL) {
            const afterSeq = typeof args.afterSeq === 'number' && Number.isSafeInteger(args.afterSeq) && args.afterSeq >= 0
              ? args.afterSeq
              : 0
            const epoch = typeof args.epoch === 'string' ? args.epoch : undefined
            try {
              const data = await this.backend.pollEvents(afterSeq, epoch)
              return jsonRpcOk(id, toolResult({ ok: true, data }))
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
            }
          }

          if (name === SET_VISIBILITY_TOOL) {
            const visible = Boolean(args.visible)
            const activeConversationId = typeof args.activeConversationId === 'string'
              ? args.activeConversationId
              : undefined
            try {
              await this.backend.setVisibility(visible, activeConversationId)
              return jsonRpcOk(id, toolResult({ ok: true, data: { visible } }))
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
            }
          }

          if (name === GET_BROKER_INFO_TOOL) {
            try {
              const info = await this.backend.getBrokerInfo()
              return jsonRpcOk(id, toolResult({ ok: true, data: info }))
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
            }
          }

          if (name === PROBE_PUSH_TOOL) {
            try {
              const res = await this.backend.probePush()
              return jsonRpcOk(id, toolResult({ ok: true, data: res }))
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
            }
          }

          const method = fromMcpToolName(name)
          if (!method) {
            return jsonRpcError(id, -32601, `Unknown tool: ${name}`)
          }

          // Workspace context is per-workspace (owned by this stdio proxy, not the shared broker).
          if (method === 'chat.getWorkspaceContext' && this.readWorkspaceContext) {
            try {
              const ctx = await this.readWorkspaceContext()
              const formatted = ctx ? [ctx.displayName, ctx.branch].filter(Boolean).join(' / ') : ''
              return jsonRpcOk(id, toolResult({ ok: true, data: formatted }))
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
            }
          }

          try {
            const result = await this.backend.invoke(method, args)
            return jsonRpcOk(id, toolResult({ ok: true, data: result === undefined ? null : result }))
          } catch (error) {
            return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true))
          }
        }

        case 'prompts/list':
          return jsonRpcOk(id, { prompts: [] })

        default:
          return jsonRpcError(id, -32601, `Method not found: ${msg.method}`)
      }
    } catch (error) {
      return jsonRpcError(id, -32603, error instanceof Error ? error.message : String(error))
    }
  }
}

function toErrorEnvelope(error: unknown): ToolEnvelope {
  const err = error as { message?: string; code?: string; retryAfterMs?: number }
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err?.message ?? error),
    ...(typeof err?.code === 'string' ? { code: err.code } : {}),
    ...(typeof err?.retryAfterMs === 'number' ? { retryAfterMs: err.retryAfterMs } : {}),
  }
}

export function serializeJsonRpcLine(message: JsonRpcMessage): string {
  return JSON.stringify(message) + '\n'
}
