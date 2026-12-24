import type { JsonValue, PluginPanelEvents, PluginRequests, StorageApi } from 'orca'
import type { ChatEvent } from '../vendor/chat-core/chat-protocol.ts'
import {
  EVENTS_RESOURCE_URI,
  EXTENSION_NAME,
  EXTENSION_VERSION,
  GET_BROKER_INFO_TOOL,
  MCP_APPS_PROTOCOL_VERSION,
  POLL_EVENTS_TOOL,
  PROBE_PUSH_TOOL,
  SET_VISIBILITY_TOOL,
  toMcpToolName,
  type BrokerStatusInfo,
  type ChatMethod,
  type PollEventsResult,
  type ToolEnvelope,
} from './types.ts'

export type ThemeMode = 'light' | 'dark'

export interface HostMessageTarget {
  postMessage(message: unknown, targetOrigin: string): void
}

export interface HostAdapterEnv {
  target: HostMessageTarget
  addMessageListener(listener: (event: { data: unknown; source?: unknown }) => void): () => void
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  initialTheme?: ThemeMode
  onThemeApplied?: (theme: ThemeMode, variables?: Record<string, string>) => void
  addExternalThemeListener?: (listener: (theme: ThemeMode) => void) => () => void
  initialDocumentVisible?: boolean
  addVisibilityListener?: (listener: (visible: boolean) => void) => () => void
  defaultTimeoutMs?: number
  visibilityHeartbeatMs?: number
  fallbackPollMs?: number
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface CallToolResult {
  isError?: boolean
  content?: Array<{ type?: string; text?: string }>
  structuredContent?: unknown
}

function normalizeTheme(value: unknown): ThemeMode | undefined {
  if (value === 'dark' || value === 'light') return value
  return undefined
}

function extractHostVisibility(record: Record<string, unknown>): boolean | undefined {
  if (typeof record['codely.appVisible'] === 'boolean') return record['codely.appVisible']
  if (typeof record.appVisible === 'boolean') return record.appVisible
  if (typeof record.visible === 'boolean') return record.visible
  if (typeof record.isVisible === 'boolean') return record.isVisible
  if (typeof record.hidden === 'boolean') return !record.hidden
  if (record.visibility === 'visible') return true
  if (record.visibility === 'hidden') return false
  return undefined
}

function createStorageAdapter(backing: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined): StorageApi {
  const prefix = 'puresoft-chat:'
  const memory = new Map<string, string>()

  return {
    async get(key: string): Promise<JsonValue | undefined> {
      const fullKey = prefix + key
      let raw: string | null = null
      try {
        raw = backing ? backing.getItem(fullKey) : (memory.get(fullKey) ?? null)
      } catch {
        raw = memory.get(fullKey) ?? null
      }
      if (raw === null) return undefined
      try {
        return JSON.parse(raw) as JsonValue
      } catch {
        return undefined
      }
    },
    async set(key: string, value: JsonValue): Promise<void> {
      const fullKey = prefix + key
      const serialized = JSON.stringify(value)
      memory.set(fullKey, serialized)
      try {
        backing?.setItem(fullKey, serialized)
      } catch {
        // Fallback to in-memory map if storage quota or sandbox blocks writes.
      }
    },
    async delete(key: string): Promise<void> {
      const fullKey = prefix + key
      memory.delete(fullKey)
      try {
        backing?.removeItem(fullKey)
      } catch {
        // Ignore storage deletion errors.
      }
    },
  }
}

function parseToolEnvelope<T>(result: CallToolResult): T {
  let envelope: ToolEnvelope<T> | undefined
  const textBlock = Array.isArray(result?.content)
    ? result.content.find(item => item?.type === 'text' && typeof item.text === 'string')
    : undefined

  if (textBlock?.text) {
    try {
      const parsed = JSON.parse(textBlock.text)
      if (parsed && typeof parsed === 'object' && 'ok' in parsed) {
        envelope = parsed as ToolEnvelope<T>
      }
    } catch {
      // Non-JSON error text from host/transport.
      if (result.isError) throw new Error(textBlock.text)
    }
  } else if (result?.structuredContent && typeof result.structuredContent === 'object' && 'ok' in result.structuredContent) {
    envelope = result.structuredContent as ToolEnvelope<T>
  }

  if (envelope) {
    if (envelope.ok) return envelope.data
    const error = new Error(envelope.error || '操作失败') as Error & { code?: string; retryAfterMs?: number }
    if (envelope.code) error.code = envelope.code
    if (typeof envelope.retryAfterMs === 'number') error.retryAfterMs = envelope.retryAfterMs
    throw error
  }

  if (result?.isError) {
    throw new Error(textBlock?.text || 'MCP tool call failed')
  }
  return undefined as T
}

export interface HostAdapterDiagnostics {
  protocolVersion: string
  handshakeReady: boolean
  subscribed: boolean
  visible: boolean
  theme: ThemeMode
  eventCursor: number
  eventEpoch: string | null
  pushNotificationCount: number
  lastError: string | null
}

export interface CoworkHostAdapter {
  orca: OrcaFrameWindow
  ready: Promise<void>
  getTheme(): ThemeMode
  getDiagnostics(): HostAdapterDiagnostics
  getBrokerInfo(): Promise<BrokerStatusInfo>
  probePush(): Promise<{ cursor: number; epoch: string }>
  dispose(): void
}

export function createCoworkHostAdapter(env: HostAdapterEnv): CoworkHostAdapter {
  const defaultTimeoutMs = env.defaultTimeoutMs ?? 60_000
  const visibilityHeartbeatMs = env.visibilityHeartbeatMs ?? 15_000
  const fallbackPollMs = env.fallbackPollMs ?? 4_000
  const pending = new Map<number, PendingRpc>()
  const eventListeners = new Set<(event: ChatEvent) => void>()
  const themeListeners = new Set<(theme: { colorScheme: ThemeMode }) => void>()
  let nextRpcId = 1
  let currentTheme: ThemeMode = env.initialTheme ?? 'light'
  let docVisible = env.initialDocumentVisible ?? true
  let hostVisible: boolean | undefined
  let effectiveVisible = docVisible
  let eventCursor = 0
  let eventEpoch: string | null = null
  let pushNotificationCount = 0
  let lastDrainAt = 0
  let draining = false
  let drainRequested = false
  let disposed = false
  let handshakeReady = false
  let subscribed = false
  let negotiatedProtocolVersion = MCP_APPS_PROTOCOL_VERSION
  let lastError: string | null = null
  let visibilityTimer: ReturnType<typeof setInterval> | undefined
  let fallbackPollTimer: ReturnType<typeof setInterval> | undefined

  function applyTheme(next: ThemeMode, variables?: Record<string, string>) {
    currentTheme = next
    env.onThemeApplied?.(next, variables)
    for (const listener of themeListeners) {
      try { listener({ colorScheme: next }) } catch { /* isolate listener errors */ }
    }
  }

  function sendNotification(method: string, params: Record<string, unknown> = {}) {
    if (disposed) return
    env.target.postMessage({ jsonrpc: '2.0', method, params }, '*')
  }

  function sendRequest<T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = defaultTimeoutMs,
  ): Promise<T> {
    if (disposed) return Promise.reject(new Error('Host adapter disposed'))
    const id = nextRpcId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`MCP App request timed out: ${method}`))
      }, timeoutMs)
      pending.set(id, {
        resolve: value => resolve(value as T),
        reject,
        timer,
      })
      try {
        env.target.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  function emitChatEvent(event: ChatEvent) {
    for (const listener of eventListeners) {
      try { listener(event) } catch { /* isolate UI listener errors */ }
    }
  }

  async function callToolRaw<T>(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    const raw = await sendRequest<CallToolResult>('tools/call', { name, arguments: args }, timeoutMs)
    return parseToolEnvelope<T>(raw)
  }

  function reportVisibility(visible: boolean): void {
    if (disposed || !handshakeReady) return
    void callToolRaw(SET_VISIBILITY_TOOL, { visible }, 10_000).catch(() => {})
  }

  function syncVisibleTimers(): void {
    if (visibilityTimer) {
      clearInterval(visibilityTimer)
      visibilityTimer = undefined
    }
    if (fallbackPollTimer) {
      clearInterval(fallbackPollTimer)
      fallbackPollTimer = undefined
    }
    if (disposed || !handshakeReady || !effectiveVisible) return

    if (visibilityHeartbeatMs > 0) {
      visibilityTimer = setInterval(() => {
        if (!disposed && effectiveVisible) reportVisibility(true)
      }, visibilityHeartbeatMs)
    }

    if (fallbackPollMs > 0) {
      fallbackPollTimer = setInterval(() => {
        if (disposed || !effectiveVisible) return
        if (Date.now() - lastDrainAt >= Math.max(1_000, fallbackPollMs - 500)) {
          void drainEvents()
        }
      }, fallbackPollMs)
    }
  }

  function updateEffectiveVisibility(reconcileOnShow: boolean): void {
    const next = (hostVisible ?? true) && docVisible
    const changed = next !== effectiveVisible
    effectiveVisible = next
    if (!handshakeReady) return
    if (changed) {
      reportVisibility(next)
      syncVisibleTimers()
      if (next && reconcileOnShow) {
        void drainEvents()
        emitChatEvent({ event: 'reload', data: null })
      }
    }
  }

  function applyHostContext(ctx: unknown, reconcileOnShow = true) {
    if (!ctx || typeof ctx !== 'object') return
    const record = ctx as Record<string, unknown>
    const theme = normalizeTheme(record.theme)
    const styles = record.styles as { variables?: Record<string, string> } | undefined
    const vars = styles && typeof styles.variables === 'object' ? styles.variables : undefined
    if (theme || vars) {
      applyTheme(theme ?? currentTheme, vars)
    }
    const nextHostVisible = extractHostVisibility(record)
    if (nextHostVisible !== undefined) {
      hostVisible = nextHostVisible
      updateEffectiveVisibility(reconcileOnShow)
    }
  }

  async function drainEvents(): Promise<void> {
    if (disposed) return
    if (draining) {
      drainRequested = true
      return
    }
    draining = true
    try {
      do {
        drainRequested = false
        const args: Record<string, unknown> = { afterSeq: eventCursor }
        if (eventEpoch) args.epoch = eventEpoch
        const result = await callToolRaw<PollEventsResult>(POLL_EVENTS_TOOL, args, 30_000)
        if (disposed) return
        lastDrainAt = Date.now()
        if (result?.reset) {
          eventCursor = typeof result.cursor === 'number' && result.cursor >= 0 ? result.cursor : 0
          if (typeof result.epoch === 'string' && result.epoch) eventEpoch = result.epoch
          emitChatEvent({ event: 'reload', data: null })
          continue
        }
        if (typeof result?.cursor === 'number' && result.cursor >= eventCursor) {
          eventCursor = result.cursor
        }
        if (typeof result?.epoch === 'string' && result.epoch) {
          eventEpoch = result.epoch
        }
        if (Array.isArray(result?.events)) {
          for (const event of result.events) {
            emitChatEvent(event)
          }
        }
      } while (drainRequested && !disposed)
    } catch {
      // Transient drain error; next notification or safety-net poll will catch up.
    } finally {
      draining = false
    }
  }

  const removeMessageListener = env.addMessageListener(event => {
    const data = event.data
    if (!data || typeof data !== 'object') return
    const msg = data as Record<string, unknown>
    if (msg.jsonrpc !== '2.0') return

    // Response to an outgoing request
    if (typeof msg.id === 'number' && ('result' in msg || 'error' in msg)) {
      const entry = pending.get(msg.id)
      if (!entry) return
      pending.delete(msg.id)
      clearTimeout(entry.timer)
      if ('error' in msg && msg.error && typeof msg.error === 'object') {
        const errObj = msg.error as { message?: string; code?: string | number; data?: { code?: string; retryAfterMs?: number } }
        const error = new Error(errObj.message || 'MCP App request failed') as Error & { code?: string; retryAfterMs?: number }
        if (typeof errObj.data?.code === 'string') error.code = errObj.data.code
        else if (typeof errObj.code === 'string') error.code = errObj.code
        if (typeof errObj.data?.retryAfterMs === 'number') error.retryAfterMs = errObj.data.retryAfterMs
        entry.reject(error)
      } else {
        entry.resolve(msg.result)
      }
      return
    }

    // Incoming notification from host
    if (typeof msg.method === 'string') {
      const params = (msg.params && typeof msg.params === 'object')
        ? msg.params as Record<string, unknown>
        : {}
      if (msg.method === 'ui/notifications/host-context-changed') {
        applyHostContext(params, true)
        return
      }
      if (msg.method === 'notifications/resources/updated') {
        if (params.uri === EVENTS_RESOURCE_URI) {
          pushNotificationCount++
          void drainEvents()
        }
        return
      }
      if (msg.method === 'ping' && (typeof msg.id === 'string' || typeof msg.id === 'number')) {
        env.target.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*')
      }
    }
  })

  const removeExternalThemeListener = env.addExternalThemeListener?.(theme => {
    applyTheme(theme)
  })

  const removeVisibilityListener = env.addVisibilityListener?.(visible => {
    docVisible = visible
    updateEffectiveVisibility(true)
  })

  // Apply initial theme synchronously so first paint has the right scheme.
  env.onThemeApplied?.(currentTheme)

  const ready = (async () => {
    try {
      const initResult = await sendRequest<{ protocolVersion?: string; hostContext?: unknown }>('ui/initialize', {
        appInfo: { name: EXTENSION_NAME, version: EXTENSION_VERSION },
        appCapabilities: {},
        protocolVersion: MCP_APPS_PROTOCOL_VERSION,
      }, 15_000)
      if (disposed) return
      if (typeof initResult?.protocolVersion === 'string') {
        negotiatedProtocolVersion = initResult.protocolVersion
      }
      applyHostContext(initResult?.hostContext, false)
      sendNotification('ui/notifications/initialized', {})
      handshakeReady = true
      effectiveVisible = (hostVisible ?? true) && docVisible
      reportVisibility(effectiveVisible)
      syncVisibleTimers()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      throw error
    }
    // Subscribe to real-time event stream; do not block UI boot if host rejects subscribe.
    try {
      await sendRequest('resources/subscribe', { uri: EVENTS_RESOURCE_URI }, 10_000)
      subscribed = true
      void drainEvents()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  })()
  // Prevent unhandled rejection before the first plugin.request() awaits ready.
  ready.catch(() => {})

  const storage = createStorageAdapter(env.storage)

  const orca: OrcaFrameWindow = {
    plugin: {
      async request<K extends keyof PluginRequests>(
        method: K,
        ...args: unknown[]
      ) {
        await ready
        const input = args[0]
        const options = args[1] as { timeoutMs?: number } | undefined
        const toolName = toMcpToolName(method as ChatMethod)
        const payload = input && typeof input === 'object' && !Array.isArray(input)
          ? input as Record<string, unknown>
          : {}
        return callToolRaw(toolName, payload, options?.timeoutMs) as never
      },
      on<K extends keyof PluginPanelEvents>(_panelId: K, listener: (event: PluginPanelEvents[K]) => void) {
        const fn = listener as (event: ChatEvent) => void
        eventListeners.add(fn)
        return () => { eventListeners.delete(fn) }
      },
    },
    storage,
    shell: {
      async openExternal(url: string): Promise<void> {
        await ready
        await sendRequest('ui/open-link', { url }, 10_000)
      },
    },
    on(event: 'theme', listener: (theme: { colorScheme: ThemeMode }) => void) {
      if (event !== 'theme') return () => {}
      themeListeners.add(listener)
      listener({ colorScheme: currentTheme })
      return () => { themeListeners.delete(listener) }
    },
  }

  return {
    orca,
    ready,
    getTheme: () => currentTheme,
    getDiagnostics: () => ({
      protocolVersion: negotiatedProtocolVersion,
      handshakeReady,
      subscribed,
      visible: effectiveVisible,
      theme: currentTheme,
      eventCursor,
      eventEpoch,
      pushNotificationCount,
      lastError,
    }),
    async getBrokerInfo(): Promise<BrokerStatusInfo> {
      await ready
      return callToolRaw<BrokerStatusInfo>(GET_BROKER_INFO_TOOL, {}, 10_000)
    },
    async probePush(): Promise<{ cursor: number; epoch: string }> {
      await ready
      return callToolRaw<{ cursor: number; epoch: string }>(PROBE_PUSH_TOOL, {}, 10_000)
    },
    dispose() {
      if (disposed) return
      if (handshakeReady && effectiveVisible) {
        reportVisibility(false)
      }
      disposed = true
      if (visibilityTimer) clearInterval(visibilityTimer)
      if (fallbackPollTimer) clearInterval(fallbackPollTimer)
      visibilityTimer = undefined
      fallbackPollTimer = undefined
      removeMessageListener()
      removeExternalThemeListener?.()
      removeVisibilityListener?.()
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('Host adapter disposed'))
      }
      pending.clear()
      eventListeners.clear()
      themeListeners.clear()
    },
  }
}
