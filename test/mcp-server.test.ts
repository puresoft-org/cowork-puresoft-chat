import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { McpChatServer } from '../src/mcp-server.ts'
import { SecureDataStore } from '../src/secure-store.ts'
import {
  CHAT_METHODS,
  EVENTS_RESOURCE_URI,
  GET_BROKER_INFO_TOOL,
  INTERNAL_APP_TOOLS,
  POLL_EVENTS_TOOL,
  PROBE_PUSH_TOOL,
  SET_VISIBILITY_TOOL,
  UI_RESOURCE_MIME,
  UI_RESOURCE_URI,
  toMcpToolName,
  type JsonRpcNotification,
  type JsonRpcSuccess,
} from '../src/types.ts'

async function createTestServer() {
  const dir = await mkdtemp(join(tmpdir(), 'puresoft-cowork-mcp-'))
  const notifications: JsonRpcNotification[] = []
  const store = new SecureDataStore({
    dataDir: dir,
    cipher: false,
    hardenAcl: async () => {},
  })
  const server = new McpChatServer({
    store,
    loadAppHtml: () => '<!doctype html><html><body>puresoft-chat-test</body></html>',
    sendNotification: note => notifications.push(note),
    readWorkspaceContext: async () => ({ displayName: 'puresoft-chat', branch: 'main' }),
    eventCoalesceMs: 0,
  })
  return {
    server,
    notifications,
    cleanup: async () => {
      await server.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('MCP server initialize, resources/read and app-only tools/list conform to Cowork MCP Apps spec', async () => {
  const { server, cleanup } = await createTestServer()
  try {
    const init = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25' },
    }) as JsonRpcSuccess
    assert.equal(init.id, 1)
    const initResult = init.result as { capabilities: { resources: { subscribe: boolean }; tools: object } }
    assert.equal(initResult.capabilities.resources.subscribe, true)

    const toolsRes = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) as JsonRpcSuccess
    const { tools } = toolsRes.result as { tools: Array<{ name: string; _meta?: { ui?: { visibility?: string[] } } }> }
    assert.equal(tools.length, CHAT_METHODS.length + INTERNAL_APP_TOOLS.length)
    for (const tool of tools) {
      assert.match(tool.name, /^[a-zA-Z0-9_-]+$/)
      assert.deepEqual(tool._meta?.ui?.visibility, ['app'], `tool ${tool.name} must be app-only`)
    }
    for (const internalTool of INTERNAL_APP_TOOLS) {
      assert.ok(tools.some(t => t.name === internalTool), `missing ${internalTool}`)
    }

    const resList = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'resources/list' }) as JsonRpcSuccess
    const { resources } = resList.result as { resources: Array<{ uri: string; mimeType: string }> }
    assert.ok(resources.some(r => r.uri === UI_RESOURCE_URI && r.mimeType === UI_RESOURCE_MIME))
    assert.ok(resources.some(r => r.uri === EVENTS_RESOURCE_URI))

    const uiRead = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'resources/read',
      params: { uri: UI_RESOURCE_URI },
    }) as JsonRpcSuccess
    const content = (uiRead.result as { contents: Array<{ uri: string; mimeType: string; text: string; _meta?: { ui?: { permissions?: Record<string, object> } } }> }).contents[0]
    assert.equal(content.uri, UI_RESOURCE_URI)
    assert.equal(content.mimeType, UI_RESOURCE_MIME)
    assert.ok(content.text.includes('puresoft-chat-test'))
    assert.deepEqual(content._meta?.ui?.permissions, { clipboardWrite: {} })

    const missing = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'resources/read',
      params: { uri: 'ui://puresoft-chat/missing.html' },
    })
    assert.ok(missing && 'error' in missing && missing.error.code === -32002)
  } finally {
    await cleanup()
  }
})

test('MCP server tools/call executes chat RPCs, local workspace context, broker info and wraps errors cleanly', async () => {
  const { server, cleanup } = await createTestServer()
  try {
    const boot = await server.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: toMcpToolName('chat.getBootstrap'), arguments: {} },
    }) as JsonRpcSuccess
    const bootPayload = JSON.parse((boot.result as { content: Array<{ text: string }> }).content[0].text)
    assert.deepEqual(bootPayload, { ok: true, data: { status: 'signedOut' } })

    const wsCtx = await server.handleMessage({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: toMcpToolName('chat.getWorkspaceContext'), arguments: {} },
    }) as JsonRpcSuccess
    const wsPayload = JSON.parse((wsCtx.result as { content: Array<{ text: string }> }).content[0].text)
    assert.deepEqual(wsPayload, { ok: true, data: 'puresoft-chat / main' })

    const vis = await server.handleMessage({
      jsonrpc: '2.0',
      id: 102,
      method: 'tools/call',
      params: { name: SET_VISIBILITY_TOOL, arguments: { visible: true } },
    }) as JsonRpcSuccess
    const visPayload = JSON.parse((vis.result as { content: Array<{ text: string }> }).content[0].text)
    assert.deepEqual(visPayload, { ok: true, data: { visible: true } })

    const info = await server.handleMessage({
      jsonrpc: '2.0',
      id: 103,
      method: 'tools/call',
      params: { name: GET_BROKER_INFO_TOOL, arguments: {} },
    }) as JsonRpcSuccess
    const infoPayload = JSON.parse((info.result as { content: Array<{ text: string }> }).content[0].text)
    assert.equal(infoPayload.ok, true)
    assert.equal(infoPayload.data.mode, 'direct')
    assert.equal(infoPayload.data.visibleClientCount, 1)

    const badLogin = await server.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: toMcpToolName('chat.loginKey'), arguments: { accessKey: 'invalid-key' } },
    }) as JsonRpcSuccess
    const badResult = badLogin.result as { isError?: boolean; content: Array<{ text: string }> }
    assert.equal(badResult.isError, true)
    const errPayload = JSON.parse(badResult.content[0].text)
    assert.equal(errPayload.ok, false)
    assert.match(errPayload.error, /Personal Key/)

    const unknown = await server.handleMessage({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    })
    assert.ok(unknown && 'error' in unknown && unknown.error.code === -32601)
  } finally {
    await cleanup()
  }
})

test('MCP server resources/subscribe drives notifications/resources/updated, probePush and reset on stale cursor/epoch', async () => {
  const { server, notifications, cleanup } = await createTestServer()
  try {
    // Push before subscribing -> buffered, no notification yet
    server.eventQueue.push({ event: 'state', data: 'connecting' })
    assert.equal(notifications.length, 0)

    const sub = await server.handleMessage({
      jsonrpc: '2.0',
      id: 20,
      method: 'resources/subscribe',
      params: { uri: EVENTS_RESOURCE_URI },
    }) as JsonRpcSuccess
    assert.deepEqual(sub.result, {})

    server.eventQueue.push({ event: 'state', data: 'connected' })
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].method, 'notifications/resources/updated')
    assert.deepEqual(notifications[0].params, { uri: EVENTS_RESOURCE_URI })

    const poll1 = await server.handleMessage({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: POLL_EVENTS_TOOL, arguments: { afterSeq: 0 } },
    }) as JsonRpcSuccess
    const p1 = JSON.parse((poll1.result as { content: Array<{ text: string }> }).content[0].text)
    assert.equal(p1.ok, true)
    assert.equal(p1.data.cursor, 2)
    assert.equal(typeof p1.data.epoch, 'string')
    assert.equal(p1.data.reset, false)
    assert.equal(p1.data.events.length, 2)

    // Probe push triggers notification & increments cursor
    const probe = await server.handleMessage({
      jsonrpc: '2.0',
      id: 215,
      method: 'tools/call',
      params: { name: PROBE_PUSH_TOOL, arguments: {} },
    }) as JsonRpcSuccess
    const probeData = JSON.parse((probe.result as { content: Array<{ text: string }> }).content[0].text)
    assert.equal(probeData.ok, true)
    assert.equal(probeData.data.cursor, 3)
    assert.equal(notifications.length, 2)

    // Regression: client cursor ahead of server seq (e.g., server restarted) MUST signal reset=true
    const aheadPoll = await server.handleMessage({
      jsonrpc: '2.0',
      id: 216,
      method: 'tools/call',
      params: { name: POLL_EVENTS_TOOL, arguments: { afterSeq: 99, epoch: p1.data.epoch } },
    }) as JsonRpcSuccess
    const aheadData = JSON.parse((aheadPoll.result as { content: Array<{ text: string }> }).content[0].text)
    assert.equal(aheadData.data.reset, true)
    assert.equal(aheadData.data.cursor, 3)

    // Regression: epoch mismatch MUST signal reset=true even when afterSeq <= cursor
    const wrongEpochPoll = await server.handleMessage({
      jsonrpc: '2.0',
      id: 217,
      method: 'tools/call',
      params: { name: POLL_EVENTS_TOOL, arguments: { afterSeq: 1, epoch: 'old-broker-epoch' } },
    }) as JsonRpcSuccess
    const wrongEpochData = JSON.parse((wrongEpochPoll.result as { content: Array<{ text: string }> }).content[0].text)
    assert.equal(wrongEpochData.data.reset, true)
    assert.equal(wrongEpochData.data.epoch, p1.data.epoch)

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 23,
      method: 'resources/unsubscribe',
      params: { uri: EVENTS_RESOURCE_URI },
    })
    const countBefore = notifications.length
    server.eventQueue.push({ event: 'signedOut', data: null })
    assert.equal(notifications.length, countBefore)
  } finally {
    await cleanup()
  }
})
