import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isProcessAlive, type BrokerMetadata } from '../src/broker.ts'
import { EVENTS_RESOURCE_URI, UI_RESOURCE_MIME, UI_RESOURCE_URI, toMcpToolName } from '../src/types.ts'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundleServerPath = join(rootDir, 'bundle', 'server.js')

async function stopTestBroker(dataDir: string): Promise<void> {
  try {
    const meta = JSON.parse(await readFile(join(dataDir, 'broker.json'), 'utf8')) as BrokerMetadata
    if (!isProcessAlive(meta.pid)) return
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
      await new Promise(r => setTimeout(r, 40))
    }
    if (isProcessAlive(meta.pid)) {
      try { process.kill(meta.pid) } catch { /* ignore */ }
    }
  } catch {
    // Broker already gone.
  }
}

test('built bundle/server.js speaks stdio MCP JSON-RPC end-to-end via shared Local Broker', async () => {
  assert.ok(existsSync(bundleServerPath), 'Missing bundle/server.js')

  const dataDir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-stdio-'))
  const child = spawn(process.execPath, [bundleServerPath, '--data-dir', dataDir, '--workspace', rootDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const rl = createInterface({ input: child.stdout })
  const pending = new Map<number, (msg: Record<string, unknown>) => void>()
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
  rl.on('line', line => {
    const parsed = JSON.parse(line) as Record<string, unknown>
    if (typeof parsed.id === 'number') {
      const resolveFn = pending.get(parsed.id)
      if (resolveFn) {
        pending.delete(parsed.id)
        resolveFn(parsed)
      }
    }
  })

  const send = (id: number, method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolveFn, rejectFn) => {
      const timer = setTimeout(() => rejectFn(new Error(`Timeout waiting for ${method}; stderr=${stderr}`)), 12_000)
      pending.set(id, msg => {
        clearTimeout(timer)
        resolveFn(msg)
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })

  try {
    const init = await send(1, 'initialize', { protocolVersion: '2025-11-25' })
    assert.equal((init.result as { capabilities: { resources: { subscribe: boolean } } }).capabilities.resources.subscribe, true)

    const ui = await send(2, 'resources/read', { uri: UI_RESOURCE_URI })
    const content = (ui.result as { contents: Array<{ mimeType: string; text: string }> }).contents[0]
    assert.equal(content.mimeType, UI_RESOURCE_MIME)
    assert.ok(content.text.includes('Puresoft Chat'))
    assert.ok(content.text.includes('__puresoftCoworkHost'))

    const sub = await send(3, 'resources/subscribe', { uri: EVENTS_RESOURCE_URI })
    assert.deepEqual(sub.result, {})

    const boot = await send(4, 'tools/call', { name: toMcpToolName('chat.getBootstrap'), arguments: {} })
    const payload = JSON.parse((boot.result as { content: Array<{ text: string }> }).content[0].text)
    assert.deepEqual(payload, { ok: true, data: { status: 'signedOut' } })

    // Closing stdin immediately must still return the entire app, even over a small pipe.
    const exit = new Promise<number | null>(resolveFn => child.once('exit', resolveFn))
    const last = send(5, 'resources/read', { uri: UI_RESOURCE_URI })
    child.stdin.end()
    assert.deepEqual((await last).result, ui.result)
    const code = await exit
    assert.equal(code, 0, `expected clean exit, stderr=${stderr}`)
  } finally {
    rl.close()
    if (child.exitCode === null) child.kill()
    await stopTestBroker(dataDir)
    await rm(dataDir, { recursive: true, force: true })
  }
})
