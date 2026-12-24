import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  LocalChatBroker,
  isProcessAlive,
  shouldReplaceBroker,
  type BrokerMetadata,
} from '../src/broker.ts'
import { SecureDataStore } from '../src/secure-store.ts'
import {
  EVENTS_RESOURCE_URI,
  GET_BROKER_INFO_TOOL,
  POLL_EVENTS_TOOL,
  PROBE_PUSH_TOOL,
  SET_VISIBILITY_TOOL,
  toMcpToolName,
  type BrokerStatusInfo,
} from '../src/types.ts'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundleServerPath = join(rootDir, 'bundle', 'server.js')

interface StdioMcpClient {
  child: ChildProcessWithoutNullStreams
  notifications: Array<Record<string, unknown>>
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>
  callTool<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T>
  close(): Promise<void>
}

function spawnStdioClient(
  dataDir: string,
  workspace: string,
  envOverrides?: Record<string, string>,
): StdioMcpClient {
  const child = spawn(process.execPath, [
    bundleServerPath,
    '--data-dir', dataDir,
    '--workspace', workspace,
    '--idle-timeout-ms', '60000',
  ], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: envOverrides ? { ...process.env, ...envOverrides } : process.env,
  })
  const rl = createInterface({ input: child.stdout })
  const pending = new Map<number, (msg: Record<string, unknown>) => void>()
  const notifications: Array<Record<string, unknown>> = []
  let stderr = ''
  let nextId = 1

  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    if (typeof parsed.id === 'number') {
      const resolveFn = pending.get(parsed.id)
      if (resolveFn) {
        pending.delete(parsed.id)
        resolveFn(parsed)
      }
    } else if (typeof parsed.method === 'string') {
      notifications.push(parsed)
    }
  })

  const send = (method: string, params: Record<string, unknown> = {}) => {
    const id = nextId++
    return new Promise<Record<string, unknown>>((resolveFn, rejectFn) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        rejectFn(new Error(`Timeout waiting for ${method}; stderr=${stderr}`))
      }, 15_000)
      pending.set(id, msg => {
        clearTimeout(timer)
        resolveFn(msg)
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  return {
    child,
    notifications,
    send,
    async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
      const res = await send('tools/call', { name, arguments: args })
      const content = (res.result as { content?: Array<{ text: string }> })?.content?.[0]?.text
      assert.ok(content, `Expected tool content for ${name}: ${JSON.stringify(res)}`)
      const envelope = JSON.parse(content) as { ok: boolean; data?: T; error?: string }
      assert.equal(envelope.ok, true, `Tool ${name} failed: ${envelope.error}`)
      return envelope.data as T
    },
    async close() {
      rl.close()
      if (child.exitCode === null) {
        child.stdin.end()
        await new Promise<void>(resolveFn => {
          const timer = setTimeout(() => {
            if (child.exitCode === null) child.kill()
            resolveFn()
          }, 3_000)
          child.once('exit', () => {
            clearTimeout(timer)
            resolveFn()
          })
        })
      }
    },
  }
}

async function shutdownBrokerInDir(dataDir: string): Promise<void> {
  try {
    const raw = await readFile(join(dataDir, 'broker.json'), 'utf8')
    const meta = JSON.parse(raw) as BrokerMetadata
    if (isProcessAlive(meta.pid)) {
      await new Promise<void>(resolveFn => {
        const sock = net.connect(meta.pipePath)
        const timer = setTimeout(() => { sock.destroy(); resolveFn() }, 2000)
        sock.once('connect', () => {
          sock.write(JSON.stringify({ type: 'req', id: 1, method: 'broker.auth', params: { token: meta.token } }) + '\n')
          sock.write(JSON.stringify({ type: 'req', id: 2, method: 'broker.shutdown', params: { reason: 'test-cleanup' } }) + '\n')
        })
        sock.on('close', () => { clearTimeout(timer); resolveFn() })
        sock.on('error', () => { clearTimeout(timer); resolveFn() })
      })
      const deadline = Date.now() + 3000
      while (Date.now() < deadline && isProcessAlive(meta.pid)) {
        await new Promise(r => setTimeout(r, 50))
      }
      if (isProcessAlive(meta.pid)) {
        try { process.kill(meta.pid) } catch { /* ignore */ }
      }
    }
  } catch {
    // Already exited.
  }
}

test('shouldReplaceBroker upgrades newer semver and newer buildHash without downgrade ping-pong', () => {
  const v1a = { buildVersion: '1.0.0', buildHash: 'aaa', buildTime: 1000 }
  const v1b = { buildVersion: '1.0.0', buildHash: 'bbb', buildTime: 2000 }
  const v2 = { buildVersion: '1.1.0', buildHash: 'ccc', buildTime: 500 }

  assert.equal(shouldReplaceBroker(v1a, v1a), false)
  assert.equal(shouldReplaceBroker(v1a, v1b), true)
  assert.equal(shouldReplaceBroker(v1b, v1a), false, 'older build must not downgrade newer build')
  assert.equal(shouldReplaceBroker(v1b, v2), true, 'higher semver always upgrades')
  assert.equal(shouldReplaceBroker(v2, v1b), false, 'lower semver must never downgrade')
})

test('LocalChatBroker enforces IPC handshake token authentication', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-auth-'))
  const store = new SecureDataStore({ dataDir, cipher: false, hardenAcl: async () => {} })
  const broker = new LocalChatBroker({
    store,
    buildIdentity: { buildVersion: '1.0.0', buildHash: 'auth-test', buildTime: 1 },
    hardenAcl: async () => {},
    idleSignedOutMs: 60_000,
    ownershipCheckMs: 0,
  })
  try {
    const meta = await broker.start()
    // 1. Wrong token must be rejected and socket closed
    const wrongResult = await new Promise<{ closed: boolean; response?: Record<string, unknown> }>((resolveFn, rejectFn) => {
      const sock = net.connect(meta.pipePath)
      let response: Record<string, unknown> | undefined
      const rl = createInterface({ input: sock })
      rl.on('line', line => { response = JSON.parse(line) as Record<string, unknown> })
      sock.once('connect', () => {
        sock.write(JSON.stringify({ type: 'req', id: 1, method: 'broker.auth', params: { token: 'wrong-token' } }) + '\n')
      })
      sock.once('close', () => { rl.close(); resolveFn({ closed: true, response }) })
      sock.once('error', () => { rl.close(); resolveFn({ closed: true, response }) })
      setTimeout(() => rejectFn(new Error('Expected unauthorized socket to close')), 3000)
    })
    assert.equal(wrongResult.closed, true)
    assert.equal(wrongResult.response?.ok, false)
    assert.equal(wrongResult.response?.code, 'UNAUTHORIZED')

    // 2. Non-auth first message must be rejected immediately
    const skippedAuth = await new Promise<{ closed: boolean; response?: Record<string, unknown> }>((resolveFn, rejectFn) => {
      const sock = net.connect(meta.pipePath)
      let response: Record<string, unknown> | undefined
      const rl = createInterface({ input: sock })
      rl.on('line', line => { response = JSON.parse(line) as Record<string, unknown> })
      sock.once('connect', () => {
        sock.write(JSON.stringify({ type: 'req', id: 1, method: 'broker.getInfo', params: {} }) + '\n')
      })
      sock.once('close', () => { rl.close(); resolveFn({ closed: true, response }) })
      sock.once('error', () => { rl.close(); resolveFn({ closed: true, response }) })
      setTimeout(() => rejectFn(new Error('Expected unauthenticated socket to close')), 3000)
    })
    assert.equal(skippedAuth.closed, true)
    assert.equal(skippedAuth.response?.code, 'UNAUTHORIZED')
  } finally {
    await broker.close('test-done')
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('Multiple concurrent bundle/server.js stdio clients converge on one shared Broker, broadcast events and survive disconnect/reopen', async () => {
  assert.ok(existsSync(bundleServerPath), 'Missing bundle/server.js')

  const dataDir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-multi-'))
  const wsA = await mkdtemp(join(tmpdir(), 'puresoft-ws-a-'))
  const wsB = await mkdtemp(join(tmpdir(), 'puresoft-ws-b-'))
  const wsC = await mkdtemp(join(tmpdir(), 'puresoft-ws-c-'))

  const c1 = spawnStdioClient(dataDir, wsA)
  const c2 = spawnStdioClient(dataDir, wsB)
  const c3 = spawnStdioClient(dataDir, wsC)
  let c4: StdioMcpClient | undefined

  try {
    await Promise.all([
      c1.send('initialize', { protocolVersion: '2025-11-25' }),
      c2.send('initialize', { protocolVersion: '2025-11-25' }),
      c3.send('initialize', { protocolVersion: '2025-11-25' }),
    ])

    // Trigger concurrent connection/startup race across all 3 clients
    const [info1, info2, info3] = await Promise.all([
      c1.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL),
      c2.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL),
      c3.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL),
    ])

    assert.equal(info1.mode, 'broker')
    assert.ok(info1.pid > 0 && info1.pid !== process.pid)
    assert.equal(info1.pid, info2.pid, 'client 1 and 2 must share exact same broker PID')
    assert.equal(info1.pid, info3.pid, 'client 1 and 3 must share exact same broker PID')
    assert.equal(info1.eventEpoch, info2.eventEpoch)

    // Each stdio proxy reports its OWN local workspace context
    const [ctx1, ctx2] = await Promise.all([
      c1.callTool<string>(toMcpToolName('chat.getWorkspaceContext')),
      c2.callTool<string>(toMcpToolName('chat.getWorkspaceContext')),
    ])
    assert.ok(ctx1.includes('puresoft-ws-a-'))
    assert.ok(ctx2.includes('puresoft-ws-b-'))

    // Subscribe on c1 and c2, push an event via c1 -> BOTH receive notifications/resources/updated
    await Promise.all([
      c1.send('resources/subscribe', { uri: EVENTS_RESOURCE_URI }),
      c2.send('resources/subscribe', { uri: EVENTS_RESOURCE_URI }),
      c1.callTool(SET_VISIBILITY_TOOL, { visible: true }),
    ])

    const probe = await c1.callTool<{ cursor: number; epoch: string }>(PROBE_PUSH_TOOL)
    assert.ok(probe.cursor >= 1)

    const deadline = Date.now() + 5_000
    while (
      Date.now() < deadline &&
      (!c1.notifications.some(n => n.method === 'notifications/resources/updated') ||
        !c2.notifications.some(n => n.method === 'notifications/resources/updated'))
    ) {
      await new Promise(r => setTimeout(r, 40))
    }
    assert.ok(c1.notifications.some(n => n.method === 'notifications/resources/updated'))
    assert.ok(c2.notifications.some(n => n.method === 'notifications/resources/updated'))

    const [p1, p2] = await Promise.all([
      c1.callTool<{ cursor: number; events: unknown[]; reset: boolean }>(POLL_EVENTS_TOOL, { afterSeq: 0 }),
      c2.callTool<{ cursor: number; events: unknown[]; reset: boolean }>(POLL_EVENTS_TOOL, { afterSeq: 0 }),
    ])
    assert.equal(p1.cursor, probe.cursor)
    assert.equal(p2.cursor, probe.cursor)
    assert.equal(p1.reset, false)
    assert.equal(p2.reset, false)

    // Disconnecting c1 does NOT disrupt c2 or the shared broker
    await c1.close()
    await new Promise(r => setTimeout(r, 120))
    const infoAfterDrop = await c2.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL)
    assert.equal(infoAfterDrop.pid, info1.pid)
    assert.equal(infoAfterDrop.visibleClientCount, 0, 'closed visible client must drop visible count')

    // Reopening a fresh tab (c4) hits the EXACT SAME warm broker with preserved event cursor
    c4 = spawnStdioClient(dataDir, wsA)
    await c4.send('initialize', { protocolVersion: '2025-11-25' })
    const info4 = await c4.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL)
    assert.equal(info4.pid, info1.pid)
    assert.equal(info4.eventEpoch, info1.eventEpoch)
    assert.ok(info4.eventCursor >= probe.cursor)
  } finally {
    await Promise.all([c1.close(), c2.close(), c3.close(), c4?.close()])
    await shutdownBrokerInDir(dataDir)
    await Promise.all([
      rm(dataDir, { recursive: true, force: true }),
      rm(wsA, { recursive: true, force: true }),
      rm(wsB, { recursive: true, force: true }),
      rm(wsC, { recursive: true, force: true }),
    ])
  }
})

test('Upgraded bundle/server.js gracefully replaces outdated running Broker', async () => {
  assert.ok(existsSync(bundleServerPath), 'Missing bundle/server.js')

  const dataDir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-upgrade-'))
  const oldClient = spawnStdioClient(dataDir, rootDir, {
    PURESOFT_BROKER_BUILD_VERSION: '1.0.0',
    PURESOFT_BROKER_BUILD_HASH: 'oldhash11111111',
    PURESOFT_BROKER_BUILD_TIME: '1000',
  })
  let newClient: StdioMcpClient | undefined
  let staleClient: StdioMcpClient | undefined

  try {
    await oldClient.send('initialize', { protocolVersion: '2025-11-25' })
    const oldInfo = await oldClient.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL)
    assert.equal(oldInfo.buildVersion, '1.0.0')
    assert.equal(oldInfo.buildHash, 'oldhash11111111')
    assert.equal(isProcessAlive(oldInfo.pid), true)

    // Connect an upgraded client -> must shut down old broker and start new broker
    newClient = spawnStdioClient(dataDir, rootDir, {
      PURESOFT_BROKER_BUILD_VERSION: '1.0.1',
      PURESOFT_BROKER_BUILD_HASH: 'newhash22222222',
      PURESOFT_BROKER_BUILD_TIME: '2000',
    })
    await newClient.send('initialize', { protocolVersion: '2025-11-25' })
    const newInfo = await newClient.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL)
    assert.equal(newInfo.buildVersion, '1.0.1')
    assert.equal(newInfo.buildHash, 'newhash22222222')
    assert.notEqual(newInfo.pid, oldInfo.pid)
    assert.equal(isProcessAlive(oldInfo.pid), false, 'old broker process must exit after upgrade takeover')

    // A stale older client connecting afterward must NOT downgrade the newer broker
    staleClient = spawnStdioClient(dataDir, rootDir, {
      PURESOFT_BROKER_BUILD_VERSION: '1.0.0',
      PURESOFT_BROKER_BUILD_HASH: 'oldhash11111111',
      PURESOFT_BROKER_BUILD_TIME: '1000',
    })
    await staleClient.send('initialize', { protocolVersion: '2025-11-25' })
    const afterStale = await staleClient.callTool<BrokerStatusInfo>(GET_BROKER_INFO_TOOL)
    assert.equal(afterStale.pid, newInfo.pid, 'older client must reuse newer broker instead of downgrading')
    assert.equal(afterStale.buildVersion, '1.0.1')
  } finally {
    await Promise.all([oldClient.close(), newClient?.close(), staleClient?.close()])
    await shutdownBrokerInDir(dataDir)
    await rm(dataDir, { recursive: true, force: true })
  }
})
