import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, open, readFile, stat, unlink } from 'node:fs/promises'
import net from 'node:net'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { PluginRequests } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { startChatWorker } from '../vendor/chat-core/chat-worker.ts'
import type { Bootstrap, CachedBootstrap, ChatEvent, Contacts } from '../vendor/chat-core/chat-protocol.ts'
import type { ConversationSummary } from '../vendor/chat-core/sdk/types.ts'
import type { PuresoftUserClient, UserClientOptions } from '../vendor/chat-core/sdk/user.ts'
import { ChatEventQueue } from './event-queue.ts'
import { BackgroundToastNotifier, type ToastDeliverer } from './notifications.ts'
import { atomicWriteJson, hardenPathPermissions, type AclHardener, type SecureDataStore } from './secure-store.ts'
import {
  EVENTS_RESOURCE_URI,
  EXTENSION_VERSION,
  type BrokerStatusInfo,
  type BuildIdentity,
  type ChatMethod,
  type PollEventsResult,
} from './types.ts'

export interface ChatBackend {
  invoke(method: ChatMethod, args: Record<string, unknown>): Promise<unknown>
  pollEvents(afterSeq: number, expectedEpoch?: string): Promise<PollEventsResult>
  subscribeEvents(onUpdate: () => void): Promise<() => Promise<void>>
  setVisibility(visible: boolean, activeConversationId?: string): Promise<void>
  getBrokerInfo(): Promise<BrokerStatusInfo>
  probePush(): Promise<{ cursor: number; epoch: string }>
  close(): Promise<void>
}

export interface BrokerMetadata extends BuildIdentity {
  pid: number
  pipePath: string
  token: string
  startedAt: string
}

interface IpcRequest {
  type: 'req'
  id: number
  method: string
  params?: Record<string, unknown>
}

interface IpcResponse {
  type: 'res'
  id: number
  ok: boolean
  data?: unknown
  error?: string
  code?: string
  retryAfterMs?: number
}

interface IpcNotification {
  type: 'notify'
  method: string
  params?: Record<string, unknown>
}

type IpcEnvelope = IpcRequest | IpcResponse | IpcNotification

const BROKER_META_FILE = 'broker.json'
const BROKER_LOCK_FILE = 'broker.lock'
const DEFAULT_VISIBILITY_LEASE_MS = 40_000
const DEFAULT_IDLE_SIGNED_OUT_MS = 30_000
const DEFAULT_IDLE_SIGNED_IN_MS = 30 * 60 * 1000
const AUTH_TIMEOUT_MS = 5_000
const LOCK_STALE_MS = 15_000

export function resolveUserIdentity(): string {
  try {
    const info = userInfo()
    if (info.username) return info.username.toLowerCase()
  } catch {
    // Ignore restricted environments.
  }
  return (process.env.USERNAME || process.env.USER || 'user').toLowerCase()
}

export function computeBrokerPipePath(
  dataDir: string,
  userIdentity = resolveUserIdentity(),
  platform: NodeJS.Platform = process.platform,
): string {
  const normalizedDir = platform === 'win32' ? resolve(dataDir).toLowerCase() : resolve(dataDir)
  if (platform === 'win32') {
    const hash = createHash('sha256')
      .update(`${userIdentity}\0${normalizedDir}`)
      .digest('hex')
      .slice(0, 24)
    return `\\\\.\\pipe\\puresoft-chat-cowork-${hash}`
  }
  return join(normalizedDir, 'broker.sock')
}

function parseSemver(version: string): [number, number, number] {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!match) return [0, 0, 0]
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  }
  return 0
}

export function shouldReplaceBroker(running: BuildIdentity, incoming: BuildIdentity): boolean {
  const cmp = compareSemver(incoming.buildVersion, running.buildVersion)
  if (cmp > 0) return true
  if (cmp < 0) return false
  if (incoming.buildHash && running.buildHash && incoming.buildHash !== running.buildHash) {
    return incoming.buildTime >= running.buildTime
  }
  return false
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    return code === 'EPERM'
  }
}

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length || bufA.length === 0) return false
  return timingSafeEqual(bufA, bufB)
}

function serializeError(error: unknown): { error: string; code?: string; retryAfterMs?: number } {
  const err = error as { message?: string; code?: string; retryAfterMs?: number }
  return {
    error: err instanceof Error ? err.message : String(err?.message ?? error),
    ...(typeof err?.code === 'string' ? { code: err.code } : {}),
    ...(typeof err?.retryAfterMs === 'number' ? { retryAfterMs: err.retryAfterMs } : {}),
  }
}

function deserializeError(res: { error?: string; code?: string; retryAfterMs?: number }): Error {
  const error = new Error(res.error || 'Broker RPC failed') as Error & { code?: string; retryAfterMs?: number }
  if (res.code) error.code = res.code
  if (typeof res.retryAfterMs === 'number') error.retryAfterMs = res.retryAfterMs
  return error
}

async function readBrokerMetadata(dataDir: string): Promise<BrokerMetadata | null> {
  try {
    const raw = await readFile(join(dataDir, BROKER_META_FILE), 'utf8')
    const parsed = JSON.parse(raw) as Partial<BrokerMetadata>
    if (
      typeof parsed?.pid === 'number' &&
      typeof parsed?.pipePath === 'string' &&
      typeof parsed?.token === 'string' &&
      typeof parsed?.buildVersion === 'string' &&
      typeof parsed?.buildHash === 'string'
    ) {
      return {
        pid: parsed.pid,
        pipePath: parsed.pipePath,
        token: parsed.token,
        buildVersion: parsed.buildVersion,
        buildHash: parsed.buildHash,
        buildTime: typeof parsed.buildTime === 'number' ? parsed.buildTime : 0,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : new Date(0).toISOString(),
      }
    }
  } catch {
    // Missing or unreadable metadata.
  }
  return null
}

function delay(ms: number): Promise<void> {
  return new Promise(resolveFn => setTimeout(resolveFn, ms))
}

export interface DirectChatBackendOptions {
  store: SecureDataStore
  buildIdentity?: BuildIdentity
  createUserClient?: (options: UserClientOptions) => PuresoftUserClient
  readWorkspaceContext?: () => Promise<{ displayName?: string; branch?: string } | null>
  deliverToast?: ToastDeliverer
  hasVisibleClient?: () => boolean
  eventCoalesceMs?: number
  log?: (message: string) => void
  mode?: 'broker' | 'direct'
  getClientCounts?: () => { clientCount: number; visibleClientCount: number }
}

export class DirectChatBackend implements ChatBackend {
  private readonly handlers = new Map<ChatMethod, (input: unknown) => unknown>()
  private readonly queue: ChatEventQueue
  private readonly stopWorker: () => Promise<void> | void
  private readonly notifier: BackgroundToastNotifier
  private readonly updateListeners = new Set<() => void>()
  private readonly buildIdentity: BuildIdentity
  private readonly mode: 'broker' | 'direct'
  private readonly getClientCounts: () => { clientCount: number; visibleClientCount: number }
  private readonly startedAt = new Date().toISOString()
  private readonly log: (message: string) => void

  private signedIn = false
  private wsState = 'disconnected'
  private directVisible = false
  private closed = false

  constructor(options: DirectChatBackendOptions) {
    this.log = options.log ?? (() => {})
    this.mode = options.mode ?? 'direct'
    this.buildIdentity = options.buildIdentity ?? {
      buildVersion: EXTENSION_VERSION,
      buildHash: 'dev',
      buildTime: 0,
    }
    this.getClientCounts = options.getClientCounts ?? (() => ({
      clientCount: 1,
      visibleClientCount: this.directVisible ? 1 : 0,
    }))

    this.notifier = new BackgroundToastNotifier({
      hasVisibleClient: options.hasVisibleClient ?? (() => this.directVisible),
      isEnabled: async () => (await options.store.settings.get('notifications')) !== false,
      deliver: options.deliverToast,
      log: this.log,
    })

    this.queue = new ChatEventQueue({
      coalesceMs: options.eventCoalesceMs ?? 16,
      onNotify: () => {
        if (this.closed) return
        for (const listener of this.updateListeners) {
          try { listener() } catch { /* isolate listener errors */ }
        }
      },
    })

    const orcaApi: OrcaWorkerApi = {
      storage: options.store.storage,
      secrets: options.store.secrets,
      settings: {
        get: key => options.store.settings.get(key),
        onDidChange: listener => options.store.settings.onDidChange(listener),
      },
      panels: {
        handle: <K extends keyof PluginRequests>(name: K, handler: (input: never) => unknown) => {
          this.handlers.set(name as ChatMethod, handler as (input: unknown) => unknown)
        },
        post: (_panelId, rawEvent) => {
          const event = rawEvent as ChatEvent
          this.observeEvent(event)
          this.queue.push(event)
        },
      },
      host: {
        call: async method => {
          if (method === 'workspace.readContext') {
            return (await options.readWorkspaceContext?.()) ?? null
          }
          return null
        },
      },
      log: message => this.log(message),
    }

    this.stopWorker = startChatWorker(
      orcaApi,
      options.createUserClient,
      'Tuanjie Cowork · Puresoft Chat',
    )

    // Hydrate cached bootstrap on startup so background notifications have `me` and rooms
    // even before any Cowork tab opens.
    void this.invoke('chat.getCachedBootstrap', {}).catch(() => {})
  }

  get eventQueue(): ChatEventQueue {
    return this.queue
  }

  get isSignedIn(): boolean {
    return this.signedIn
  }

  get toastNotifier(): BackgroundToastNotifier {
    return this.notifier
  }

  private observeEvent(event: ChatEvent): void {
    if (event.event === 'state') {
      this.wsState = event.data
      if (event.data !== 'disconnected') this.signedIn = true
    } else if (event.event === 'connected') {
      this.wsState = 'connected'
      this.signedIn = true
    } else if (event.event === 'signedOut') {
      this.signedIn = false
      this.wsState = 'disconnected'
    }
    void this.notifier.handleEvent(event).catch(() => {})
  }

  async invoke(method: ChatMethod, args: Record<string, unknown>): Promise<unknown> {
    const handler = this.handlers.get(method)
    if (!handler) {
      throw new Error(`Handler not registered for ${method}`)
    }
    const result = await handler(args)
    this.observeRpcResult(method, result)
    return result === undefined ? null : result
  }

  private observeRpcResult(method: ChatMethod, result: unknown): void {
    if (method === 'chat.getBootstrap' || method === 'chat.loginKey') {
      const boot = result as Bootstrap | null
      if (boot?.status === 'signedIn') {
        this.signedIn = true
        this.wsState = boot.ws
        this.notifier.updateBootstrap(boot.me, boot.conversations, boot.friends)
      } else if (boot?.status === 'signedOut') {
        this.signedIn = false
        this.wsState = 'disconnected'
        this.notifier.clearSession()
      }
    } else if (method === 'chat.listContacts') {
      this.notifier.updateFriends((result as Contacts).friends)
    } else if (method === 'chat.getCachedBootstrap') {
      const cached = result as CachedBootstrap | null
      if (cached?.status === 'signedIn') {
        this.signedIn = true
        this.wsState = cached.ws
        this.notifier.updateBootstrap(cached.me, cached.conversations)
      }
    } else if (method === 'chat.logout') {
      this.signedIn = false
      this.wsState = 'disconnected'
      this.notifier.clearSession()
    } else if (method === 'chat.openDM' || method === 'chat.createGroup') {
      const conv = result as ConversationSummary | null
      if (conv?.id) this.notifier.updateConversation(conv)
    }
  }

  async pollEvents(afterSeq: number, expectedEpoch?: string): Promise<PollEventsResult> {
    return this.queue.poll(afterSeq, expectedEpoch)
  }

  async subscribeEvents(onUpdate: () => void): Promise<() => Promise<void>> {
    this.updateListeners.add(onUpdate)
    this.queue.subscribe(EVENTS_RESOURCE_URI)
    return async () => {
      this.updateListeners.delete(onUpdate)
      if (this.updateListeners.size === 0) {
        this.queue.unsubscribe(EVENTS_RESOURCE_URI)
      }
    }
  }

  async setVisibility(visible: boolean): Promise<void> {
    this.directVisible = visible
  }

  async getBrokerInfo(): Promise<BrokerStatusInfo> {
    const counts = this.getClientCounts()
    return {
      mode: this.mode,
      pid: process.pid,
      ...this.buildIdentity,
      clientCount: counts.clientCount,
      visibleClientCount: counts.visibleClientCount,
      signedIn: this.signedIn,
      wsState: this.wsState,
      eventCursor: this.queue.cursor,
      eventEpoch: this.queue.epoch,
      startedAt: this.startedAt,
    }
  }

  async probePush(): Promise<{ cursor: number; epoch: string }> {
    const state = (this.wsState === 'connected' || this.wsState === 'connecting' || this.wsState === 'reconnecting')
      ? this.wsState
      : 'disconnected'
    const cursor = this.queue.push({ event: 'state', data: state })
    return { cursor, epoch: this.queue.epoch }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.updateListeners.clear()
    this.queue.dispose()
    await this.stopWorker()
  }
}

interface BrokerClientConnection {
  id: string
  socket: net.Socket
  authenticated: boolean
  subscribed: boolean
  visible: boolean
  visibleUpdatedAt: number
  activeConversationId?: string
  authTimer?: ReturnType<typeof setTimeout>
}

export interface LocalChatBrokerOptions {
  store: SecureDataStore
  buildIdentity: BuildIdentity
  pipePath?: string
  hardenAcl?: AclHardener
  createUserClient?: (options: UserClientOptions) => PuresoftUserClient
  deliverToast?: ToastDeliverer
  eventCoalesceMs?: number
  visibilityLeaseMs?: number
  idleSignedOutMs?: number
  idleSignedInMs?: number
  ownershipCheckMs?: number
  onShutdown?: (reason: string) => void
  log?: (message: string) => void
}

export class LocalChatBroker {
  private readonly store: SecureDataStore
  private readonly buildIdentity: BuildIdentity
  private readonly pipePath: string
  private readonly hardener: AclHardener
  private readonly token = randomBytes(32).toString('hex')
  private readonly visibilityLeaseMs: number
  private readonly idleSignedOutMs: number
  private readonly idleSignedInMs: number
  private readonly ownershipCheckMs: number
  private readonly onShutdown?: (reason: string) => void
  private readonly log: (message: string) => void

  private readonly backend: DirectChatBackend
  private readonly clients = new Map<string, BrokerClientConnection>()
  private server?: net.Server
  private unsubscribeBackend?: () => Promise<void>
  private idleTimer?: ReturnType<typeof setTimeout>
  private ownershipTimer?: ReturnType<typeof setInterval>
  private closed = false
  private started = false
  private readonly startedAt = new Date().toISOString()

  constructor(options: LocalChatBrokerOptions) {
    this.store = options.store
    this.buildIdentity = options.buildIdentity
    this.pipePath = options.pipePath ?? computeBrokerPipePath(options.store.dataDir)
    this.hardener = options.hardenAcl ?? ((target, isDir) => hardenPathPermissions(target, isDir))
    this.visibilityLeaseMs = options.visibilityLeaseMs ?? DEFAULT_VISIBILITY_LEASE_MS
    this.idleSignedOutMs = options.idleSignedOutMs ?? DEFAULT_IDLE_SIGNED_OUT_MS
    this.idleSignedInMs = options.idleSignedInMs ?? DEFAULT_IDLE_SIGNED_IN_MS
    this.ownershipCheckMs = options.ownershipCheckMs ?? 10_000
    this.onShutdown = options.onShutdown
    this.log = options.log ?? (() => {})

    this.backend = new DirectChatBackend({
      store: options.store,
      buildIdentity: options.buildIdentity,
      createUserClient: options.createUserClient,
      deliverToast: options.deliverToast,
      hasVisibleClient: () => this.countVisibleClients() > 0,
      eventCoalesceMs: options.eventCoalesceMs ?? 16,
      log: this.log,
      mode: 'broker',
      getClientCounts: () => ({
        clientCount: this.countAuthenticatedClients(),
        visibleClientCount: this.countVisibleClients(),
      }),
    })
  }

  get endpoint(): string {
    return this.pipePath
  }

  get authToken(): string {
    return this.token
  }

  get chatBackend(): DirectChatBackend {
    return this.backend
  }

  private countAuthenticatedClients(): number {
    let count = 0
    for (const client of this.clients.values()) {
      if (client.authenticated) count++
    }
    return count
  }

  private countVisibleClients(): number {
    const now = Date.now()
    let count = 0
    for (const client of this.clients.values()) {
      if (client.authenticated && client.visible && (now - client.visibleUpdatedAt) <= this.visibilityLeaseMs) {
        count++
      }
    }
    return count
  }

  private broadcastEventsUpdated(): void {
    if (this.closed) return
    const payload = JSON.stringify({
      type: 'notify',
      method: 'events.updated',
      params: {
        cursor: this.backend.eventQueue.cursor,
        epoch: this.backend.eventQueue.epoch,
      },
    } satisfies IpcNotification) + '\n'
    for (const client of this.clients.values()) {
      if (!client.authenticated || !client.subscribed || client.socket.destroyed) continue
      try {
        client.socket.write(payload)
      } catch {
        // Disconnect handler will clean up.
      }
    }
  }

  private scheduleIdleCheck(): void {
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
    if (this.closed || this.countAuthenticatedClients() > 0) return
    const timeoutMs = this.backend.isSignedIn ? this.idleSignedInMs : this.idleSignedOutMs
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return
    this.idleTimer = setTimeout(() => {
      if (this.closed || this.countAuthenticatedClients() > 0) return
      this.log(`idle timeout (${timeoutMs}ms) reached with 0 clients; exiting`)
      void this.close('idle')
    }, timeoutMs)
    this.idleTimer.unref?.()
  }

  async start(): Promise<BrokerMetadata> {
    if (this.started) {
      return {
        pid: process.pid,
        pipePath: this.pipePath,
        token: this.token,
        ...this.buildIdentity,
        startedAt: this.startedAt,
      }
    }

    await mkdir(this.store.dataDir, { recursive: true, mode: 0o700 })
    await this.hardener(this.store.dataDir, true).catch(err => {
      this.log('warn: failed to harden broker dataDir ACL: ' + String(err))
    })

    // On POSIX, clean up stale socket if no live broker answers.
    if (process.platform !== 'win32' && existsSync(this.pipePath)) {
      const alive = await probeSocketAlive(this.pipePath, 500)
      if (!alive) {
        await unlink(this.pipePath).catch(() => {})
      }
    }

    const server = net.createServer(socket => this.handleConnection(socket))
    await new Promise<void>((resolveFn, rejectFn) => {
      const onError = (err: Error) => rejectFn(err)
      server.once('error', onError)
      server.listen(this.pipePath, () => {
        server.off('error', onError)
        resolveFn()
      })
    })
    if (process.platform !== 'win32') {
      await chmod(this.pipePath, 0o600).catch(() => {})
    }
    this.server = server
    this.started = true

    this.unsubscribeBackend = await this.backend.subscribeEvents(() => {
      this.broadcastEventsUpdated()
    })

    const metadata: BrokerMetadata = {
      pid: process.pid,
      pipePath: this.pipePath,
      token: this.token,
      ...this.buildIdentity,
      startedAt: this.startedAt,
    }
    await atomicWriteJson(join(this.store.dataDir, BROKER_META_FILE), metadata, true, this.hardener)

    this.scheduleIdleCheck()
    if (this.ownershipCheckMs > 0) {
      this.ownershipTimer = setInterval(() => {
        void this.verifyOwnership()
      }, this.ownershipCheckMs)
      this.ownershipTimer.unref?.()
    }
    return metadata
  }

  private async verifyOwnership(): Promise<void> {
    if (this.closed) return
    const meta = await readBrokerMetadata(this.store.dataDir)
    if (!meta || meta.pid !== process.pid || !safeTokenEquals(meta.token, this.token)) {
      this.log('broker metadata removed or replaced by another instance; exiting')
      void this.close('superseded')
    }
  }

  private handleConnection(socket: net.Socket): void {
    const connId = randomUUID()
    const conn: BrokerClientConnection = {
      id: connId,
      socket,
      authenticated: false,
      subscribed: false,
      visible: false,
      visibleUpdatedAt: 0,
    }
    this.clients.set(connId, conn)

    conn.authTimer = setTimeout(() => {
      if (!conn.authenticated) {
        this.log(`closing unauthenticated IPC connection ${connId}`)
        socket.destroy()
      }
    }, AUTH_TIMEOUT_MS)
    conn.authTimer.unref?.()

    const rl = createInterface({ input: socket, crlfDelay: Infinity })

    const write = (msg: IpcEnvelope) => {
      if (socket.destroyed) return
      try {
        socket.write(JSON.stringify(msg) + '\n')
      } catch {
        // Socket closed.
      }
    }

    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsed: Partial<IpcRequest>
      try {
        parsed = JSON.parse(trimmed) as Partial<IpcRequest>
      } catch {
        socket.destroy()
        return
      }
      if (parsed.type !== 'req' || typeof parsed.id !== 'number' || typeof parsed.method !== 'string') {
        socket.destroy()
        return
      }
      const reqId = parsed.id
      const method = parsed.method
      const params = (parsed.params && typeof parsed.params === 'object' && !Array.isArray(parsed.params))
        ? parsed.params as Record<string, unknown>
        : {}

      if (!conn.authenticated) {
        if (method !== 'broker.auth' || typeof params.token !== 'string' || !safeTokenEquals(params.token, this.token)) {
          write({ type: 'res', id: reqId, ok: false, error: 'Unauthorized', code: 'UNAUTHORIZED' })
          socket.destroy()
          return
        }
        conn.authenticated = true
        clearTimeout(conn.authTimer)
        conn.authTimer = undefined
        clearTimeout(this.idleTimer)
        this.idleTimer = undefined
        void this.backend.getBrokerInfo().then(info => {
          write({ type: 'res', id: reqId, ok: true, data: info })
        })
        return
      }

      void this.dispatchClientRequest(conn, method, params)
        .then(data => {
          write({ type: 'res', id: reqId, ok: true, data: data === undefined ? null : data })
        })
        .catch(error => {
          write({ type: 'res', id: reqId, ok: false, ...serializeError(error) })
        })
    })

    const cleanup = () => {
      clearTimeout(conn.authTimer)
      rl.close()
      this.clients.delete(connId)
      this.scheduleIdleCheck()
    }
    socket.on('close', cleanup)
    socket.on('error', () => {
      socket.destroy()
    })
  }

  private async dispatchClientRequest(
    conn: BrokerClientConnection,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case 'broker.ping':
        return { ok: true, pid: process.pid }

      case 'broker.getInfo':
        return this.backend.getBrokerInfo()

      case 'broker.subscribe':
        conn.subscribed = true
        return { cursor: this.backend.eventQueue.cursor, epoch: this.backend.eventQueue.epoch }

      case 'broker.unsubscribe':
        conn.subscribed = false
        conn.visible = false
        return { ok: true }

      case 'broker.setVisibility': {
        const visible = Boolean(params.visible)
        conn.visible = visible
        conn.visibleUpdatedAt = visible ? Date.now() : 0
        conn.activeConversationId = typeof params.activeConversationId === 'string'
          ? params.activeConversationId
          : undefined
        return { ok: true, visibleClientCount: this.countVisibleClients() }
      }

      case 'broker.pollEvents': {
        const afterSeq = typeof params.afterSeq === 'number' && Number.isSafeInteger(params.afterSeq) && params.afterSeq >= 0
          ? params.afterSeq
          : 0
        const expectedEpoch = typeof params.epoch === 'string' ? params.epoch : undefined
        return this.backend.pollEvents(afterSeq, expectedEpoch)
      }

      case 'broker.probePush':
        return this.backend.probePush()

      case 'broker.rpc': {
        const rpcMethod = typeof params.method === 'string' ? params.method as ChatMethod : ''
        const args = (params.args && typeof params.args === 'object' && !Array.isArray(params.args))
          ? params.args as Record<string, unknown>
          : {}
        if (!rpcMethod) throw new Error('Missing RPC method')
        return this.backend.invoke(rpcMethod, args)
      }

      case 'broker.shutdown': {
        const reason = typeof params.reason === 'string' ? params.reason : 'shutdown'
        this.log(`received broker.shutdown (reason=${reason}); shutting down gracefully`)
        setTimeout(() => {
          void this.close(reason)
        }, 10)
        return { ok: true, pid: process.pid }
      }

      default:
        throw new Error(`Unknown broker method: ${method}`)
    }
  }

  async close(reason = 'close'): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.idleTimer)
    clearInterval(this.ownershipTimer)

    const closingNote = JSON.stringify({ type: 'notify', method: 'broker.closing', params: { reason } }) + '\n'
    for (const conn of this.clients.values()) {
      clearTimeout(conn.authTimer)
      if (!conn.socket.destroyed) {
        try { conn.socket.write(closingNote) } catch { /* ignore */ }
        conn.socket.end()
        conn.socket.destroy()
      }
    }
    this.clients.clear()

    if (this.unsubscribeBackend) {
      await this.unsubscribeBackend().catch(() => {})
      this.unsubscribeBackend = undefined
    }

    if (this.server) {
      const srv = this.server
      this.server = undefined
      await new Promise<void>(resolveFn => srv.close(() => resolveFn()))
    }

    // Remove metadata only if it still points to this broker instance.
    const meta = await readBrokerMetadata(this.store.dataDir)
    if (meta && meta.pid === process.pid && safeTokenEquals(meta.token, this.token)) {
      await unlink(join(this.store.dataDir, BROKER_META_FILE)).catch(() => {})
    }
    if (process.platform !== 'win32') {
      await unlink(this.pipePath).catch(() => {})
    }

    await this.backend.close().catch(() => {})
    this.onShutdown?.(reason)
  }
}

function probeSocketAlive(pipePath: string, timeoutMs: number): Promise<boolean> {
  return new Promise(resolveFn => {
    const socket = net.connect(pipePath)
    const timer = setTimeout(() => {
      socket.destroy()
      resolveFn(false)
    }, timeoutMs)
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.destroy()
      resolveFn(true)
    })
    socket.once('error', () => {
      clearTimeout(timer)
      socket.destroy()
      resolveFn(false)
    })
  })
}

export interface BrokerIpcClientOptions {
  dataDir: string
  serverUrl: string
  buildIdentity: BuildIdentity
  brokerScriptPath: string
  brokerExecArgv?: string[]
  brokerExtraArgs?: string[]
  spawnEnv?: NodeJS.ProcessEnv
  connectTimeoutMs?: number
  startupTimeoutMs?: number
  log?: (message: string) => void
}

interface PendingIpcCall {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class BrokerIpcClient implements ChatBackend {
  private readonly dataDir: string
  private readonly serverUrl: string
  private readonly buildIdentity: BuildIdentity
  private readonly brokerScriptPath: string
  private readonly brokerExecArgv: string[]
  private readonly brokerExtraArgs: string[]
  private readonly spawnEnv?: NodeJS.ProcessEnv
  private readonly connectTimeoutMs: number
  private readonly startupTimeoutMs: number
  private readonly log: (message: string) => void

  private readonly clientId = randomUUID()
  private readonly updateListeners = new Set<() => void>()
  private readonly pending = new Map<number, PendingIpcCall>()
  private socket?: net.Socket
  private rl?: ReturnType<typeof createInterface>
  private connecting?: Promise<void>
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private reconnectAttempts = 0
  private nextId = 1
  private subscribed = false
  private visible = false
  private activeConversationId?: string
  private closed = false

  constructor(options: BrokerIpcClientOptions) {
    this.dataDir = resolve(options.dataDir)
    this.serverUrl = options.serverUrl
    this.buildIdentity = options.buildIdentity
    this.brokerScriptPath = options.brokerScriptPath
    this.brokerExecArgv = options.brokerExecArgv ?? []
    this.brokerExtraArgs = options.brokerExtraArgs ?? []
    this.spawnEnv = options.spawnEnv
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3_000
    this.startupTimeoutMs = options.startupTimeoutMs ?? 12_000
    this.log = options.log ?? (() => {})
  }

  private rejectAllPending(reason: string): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
    }
    this.pending.clear()
  }

  private detachSocket(triggerReconnect: boolean): void {
    const oldSocket = this.socket
    const oldRl = this.rl
    this.socket = undefined
    this.rl = undefined
    oldRl?.close()
    if (oldSocket && !oldSocket.destroyed) oldSocket.destroy()
    this.rejectAllPending('Broker IPC connection closed')
    if (triggerReconnect && !this.closed && this.subscribed) {
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer || this.socket) return
    const waitMs = Math.min(2_500, 150 * 2 ** this.reconnectAttempts++)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      if (this.closed || this.socket) return
      void this.ensureConnected()
        .then(() => {
          // Notify subscribers so they poll & detect epoch change / missed events.
          this.emitUpdate()
        })
        .catch(() => {
          this.scheduleReconnect()
        })
    }, waitMs)
    this.reconnectTimer.unref?.()
  }

  private emitUpdate(): void {
    for (const listener of this.updateListeners) {
      try { listener() } catch { /* isolate */ }
    }
  }

  private sendRawOnSocket<T = unknown>(
    socket: net.Socket,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolveFn, rejectFn) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectFn(new Error(`Broker IPC request timed out: ${method}`))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(id, {
        resolve: val => resolveFn(val as T),
        reject: rejectFn,
        timer,
      })
      try {
        socket.write(JSON.stringify({ type: 'req', id, method, params } satisfies IpcRequest) + '\n')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        rejectFn(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private attachSocket(socket: net.Socket): void {
    this.socket = socket
    const rl = createInterface({ input: socket, crlfDelay: Infinity })
    this.rl = rl

    rl.on('line', line => {
      const trimmed = line.trim()
      if (!trimmed) return
      let parsed: IpcEnvelope
      try {
        parsed = JSON.parse(trimmed) as IpcEnvelope
      } catch {
        return
      }
      if (parsed.type === 'res' && typeof parsed.id === 'number') {
        const entry = this.pending.get(parsed.id)
        if (!entry) return
        this.pending.delete(parsed.id)
        clearTimeout(entry.timer)
        if (parsed.ok) entry.resolve(parsed.data)
        else entry.reject(deserializeError(parsed))
        return
      }
      if (parsed.type === 'notify') {
        if (parsed.method === 'events.updated') {
          this.emitUpdate()
        } else if (parsed.method === 'broker.closing') {
          this.log('broker announced shutdown; will reconnect on demand')
        }
      }
    })

    const onDrop = () => {
      if (this.socket === socket) {
        this.detachSocket(true)
      }
    }
    socket.on('close', onDrop)
    socket.on('error', () => {
      socket.destroy()
    })
  }

  private async tryConnectExisting(): Promise<
    | { status: 'connected'; info: BrokerStatusInfo }
    | { status: 'outdated'; info: BrokerStatusInfo }
    | { status: 'unavailable' }
  > {
    const meta = await readBrokerMetadata(this.dataDir)
    if (!meta) return { status: 'unavailable' }
    if (!isProcessAlive(meta.pid)) return { status: 'unavailable' }

    let socket: net.Socket
    try {
      socket = await new Promise<net.Socket>((resolveFn, rejectFn) => {
        const sock = net.connect(meta.pipePath)
        const timer = setTimeout(() => {
          sock.destroy()
          rejectFn(new Error('connect timeout'))
        }, this.connectTimeoutMs)
        sock.once('connect', () => {
          clearTimeout(timer)
          resolveFn(sock)
        })
        sock.once('error', err => {
          clearTimeout(timer)
          sock.destroy()
          rejectFn(err)
        })
      })
    } catch {
      return { status: 'unavailable' }
    }

    this.attachSocket(socket)
    try {
      const info = await this.sendRawOnSocket<BrokerStatusInfo>(
        socket,
        'broker.auth',
        {
          token: meta.token,
          clientId: this.clientId,
          pid: process.pid,
          ...this.buildIdentity,
        },
        this.connectTimeoutMs,
      )
      if (shouldReplaceBroker(info, this.buildIdentity)) {
        this.log(
          `running broker (pid=${info.pid}, v=${info.buildVersion}, hash=${info.buildHash}) ` +
          `is outdated compared to (v=${this.buildIdentity.buildVersion}, hash=${this.buildIdentity.buildHash}); requesting upgrade`,
        )
        await this.sendRawOnSocket(socket, 'broker.shutdown', {
          reason: 'upgrade',
          targetVersion: this.buildIdentity.buildVersion,
          targetHash: this.buildIdentity.buildHash,
        }, 2_000).catch(() => {})
        this.detachSocket(false)
        await this.waitForBrokerExit(info.pid, 3_500)
        return { status: 'outdated', info }
      }
      this.reconnectAttempts = 0
      return { status: 'connected', info }
    } catch {
      this.detachSocket(false)
      return { status: 'unavailable' }
    }
  }

  private async waitForBrokerExit(pid: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (!isProcessAlive(pid)) return
      await delay(60)
    }
  }

  private async tryAcquireLock(): Promise<boolean> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const lockPath = join(this.dataDir, BROKER_LOCK_FILE)
    try {
      const handle = await open(lockPath, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8')
      } finally {
        await handle.close()
      }
      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code !== 'EEXIST') throw error
      // Check if existing lock is stale (dead holder or expired).
      try {
        const [raw, info] = await Promise.all([readFile(lockPath, 'utf8'), stat(lockPath)])
        let ownerAlive = false
        try {
          const parsed = JSON.parse(raw) as { pid?: number }
          if (typeof parsed.pid === 'number') ownerAlive = isProcessAlive(parsed.pid)
        } catch {
          ownerAlive = false
        }
        if (!ownerAlive || (Date.now() - info.mtimeMs) > LOCK_STALE_MS) {
          await unlink(lockPath).catch(() => {})
        }
      } catch {
        // Lock was just released.
      }
      return false
    }
  }

  private async releaseLock(): Promise<void> {
    await unlink(join(this.dataDir, BROKER_LOCK_FILE)).catch(() => {})
  }

  private spawnBrokerProcess(): ReturnType<typeof spawn> {
    const args = [
      ...this.brokerExecArgv,
      this.brokerScriptPath,
      '--broker',
      '--data-dir',
      this.dataDir,
      '--server-url',
      this.serverUrl,
      ...this.brokerExtraArgs,
    ]
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: this.spawnEnv ? { ...process.env, ...this.spawnEnv } : process.env,
    })
    child.unref()
    return child
  }

  async ensureConnected(): Promise<void> {
    if (this.closed) throw new Error('Broker client closed')
    if (this.socket && !this.socket.destroyed) return
    if (this.connecting) return this.connecting

    this.connecting = this.connectOrStart().finally(() => {
      this.connecting = undefined
    })
    return this.connecting
  }

  private async restoreSessionState(): Promise<void> {
    if (!this.socket || this.socket.destroyed) return
    if (this.subscribed) {
      await this.sendRawOnSocket(this.socket, 'broker.subscribe', {}, this.connectTimeoutMs)
    }
    if (this.visible) {
      await this.sendRawOnSocket(this.socket, 'broker.setVisibility', {
        visible: true,
        ...(this.activeConversationId ? { activeConversationId: this.activeConversationId } : {}),
      }, this.connectTimeoutMs).catch(() => {})
    }
  }

  private async connectOrStart(): Promise<void> {
    const deadline = Date.now() + this.startupTimeoutMs

    while (Date.now() < deadline) {
      if (this.closed) throw new Error('Broker client closed')
      const attempt = await this.tryConnectExisting()
      if (attempt.status === 'connected') {
        await this.restoreSessionState()
        return
      }

      const gotLock = await this.tryAcquireLock()
      if (!gotLock) {
        await delay(60 + Math.floor(Math.random() * 60))
        continue
      }

      try {
        // Double-check after acquiring lock in case another client just finished starting the broker.
        const secondCheck = await this.tryConnectExisting()
        if (secondCheck.status === 'connected') {
          await this.restoreSessionState()
          return
        }

        const child = this.spawnBrokerProcess()
        let childExitedEarly = false
        child.once('exit', () => { childExitedEarly = true })

        const waitUntil = Math.min(deadline, Date.now() + 8_000)
        while (Date.now() < waitUntil) {
          if (this.closed) throw new Error('Broker client closed')
          const readyAttempt = await this.tryConnectExisting()
          if (readyAttempt.status === 'connected') {
            await this.restoreSessionState()
            return
          }
          if (childExitedEarly) {
            // Another broker may have won EADDRINUSE; try once more before retrying loop.
            await delay(80)
            const retryAfterExit = await this.tryConnectExisting()
            if (retryAfterExit.status === 'connected') {
              await this.restoreSessionState()
              return
            }
            break
          }
          await delay(60)
        }
      } finally {
        await this.releaseLock()
      }
    }

    throw new Error(`Unable to connect to or start local Puresoft Chat broker within ${this.startupTimeoutMs}ms`)
  }

  private async request<T>(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    await this.ensureConnected()
    const sock = this.socket
    if (!sock || sock.destroyed) {
      throw new Error('Broker IPC connection unavailable')
    }
    try {
      return await this.sendRawOnSocket<T>(sock, method, params, timeoutMs)
    } catch (error) {
      // Retry once transparently if the connection dropped mid-flight for idempotent/broker methods.
      const isConnectionDrop = !this.socket || this.socket.destroyed
      if (isConnectionDrop && !this.closed && method !== 'broker.rpc') {
        await this.ensureConnected()
        if (this.socket && !this.socket.destroyed) {
          return this.sendRawOnSocket<T>(this.socket, method, params, timeoutMs)
        }
      }
      throw error
    }
  }

  async invoke(method: ChatMethod, args: Record<string, unknown>): Promise<unknown> {
    return this.request('broker.rpc', { method, args }, 125_000)
  }

  async pollEvents(afterSeq: number, expectedEpoch?: string): Promise<PollEventsResult> {
    return this.request<PollEventsResult>('broker.pollEvents', {
      afterSeq,
      ...(expectedEpoch ? { epoch: expectedEpoch } : {}),
    }, 30_000)
  }

  async subscribeEvents(onUpdate: () => void): Promise<() => Promise<void>> {
    this.updateListeners.add(onUpdate)
    this.subscribed = true
    await this.request('broker.subscribe', {}, 15_000)
    return async () => {
      this.updateListeners.delete(onUpdate)
      if (this.updateListeners.size === 0) {
        this.subscribed = false
        if (this.socket && !this.socket.destroyed) {
          await this.sendRawOnSocket(this.socket, 'broker.unsubscribe', {}, 5_000).catch(() => {})
        }
      }
    }
  }

  async setVisibility(visible: boolean, activeConversationId?: string): Promise<void> {
    this.visible = visible
    this.activeConversationId = activeConversationId
    await this.request('broker.setVisibility', {
      visible,
      ...(activeConversationId ? { activeConversationId } : {}),
    }, 10_000)
  }

  async getBrokerInfo(): Promise<BrokerStatusInfo> {
    return this.request<BrokerStatusInfo>('broker.getInfo', {}, 10_000)
  }

  async probePush(): Promise<{ cursor: number; epoch: string }> {
    return this.request<{ cursor: number; epoch: string }>('broker.probePush', {}, 10_000)
  }

  async shutdownBroker(reason = 'manual'): Promise<void> {
    await this.request('broker.shutdown', { reason }, 5_000).catch(() => {})
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    this.updateListeners.clear()
    this.detachSocket(false)
  }
}
