import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEvent } from '../vendor/chat-core/chat-protocol.ts'
import { createCoworkHostAdapter, type ThemeMode } from '../src/host-adapter.ts'
import {
  EVENTS_RESOURCE_URI,
  MCP_APPS_PROTOCOL_VERSION,
  POLL_EVENTS_TOOL,
  SET_VISIBILITY_TOOL,
  toMcpToolName,
} from '../src/types.ts'

function createFakeHost(overrides?: { fallbackPollMs?: number; visibilityHeartbeatMs?: number }) {
  const sent: Array<Record<string, unknown>> = []
  let listener: ((event: { data: unknown; source?: unknown }) => void) | undefined
  let externalThemeListener: ((theme: ThemeMode) => void) | undefined
  let visibilityListener: ((visible: boolean) => void) | undefined
  const appliedThemes: ThemeMode[] = []
  const storageMap = new Map<string, string>()

  const deliverFromHost = (data: unknown) => {
    listener?.({ data })
  }

  let onRequest: (msg: Record<string, unknown>) => void = () => {}

  const adapter = createCoworkHostAdapter({
    target: {
      postMessage(message: unknown) {
        const msg = message as Record<string, unknown>
        sent.push(msg)
        queueMicrotask(() => onRequest(msg))
      },
    },
    addMessageListener(fn) {
      listener = fn
      return () => { listener = undefined }
    },
    addExternalThemeListener(fn) {
      externalThemeListener = fn
      return () => { externalThemeListener = undefined }
    },
    initialDocumentVisible: true,
    addVisibilityListener(fn) {
      visibilityListener = fn
      return () => { visibilityListener = undefined }
    },
    storage: {
      getItem: k => storageMap.get(k) ?? null,
      setItem: (k, v) => { storageMap.set(k, v) },
      removeItem: k => { storageMap.delete(k) },
    },
    initialTheme: 'light',
    onThemeApplied: theme => appliedThemes.push(theme),
    defaultTimeoutMs: 2000,
    visibilityHeartbeatMs: overrides?.visibilityHeartbeatMs ?? 0,
    fallbackPollMs: overrides?.fallbackPollMs ?? 0,
  })

  return {
    adapter,
    sent,
    appliedThemes,
    storageMap,
    deliverFromHost,
    emitExternalTheme: (theme: ThemeMode) => externalThemeListener?.(theme),
    emitDocumentVisibility: (visible: boolean) => visibilityListener?.(visible),
    setHandler: (fn: (msg: Record<string, unknown>) => void) => { onRequest = fn },
  }
}

test('HostAdapter completes ui/initialize handshake, tracks visibility, resets cursor on epoch change and syncs themes', async () => {
  const host = createFakeHost()
  let pollCount = 0
  const openedLinks: string[] = []
  const visibilityReports: boolean[] = []

  host.setHandler(msg => {
    const id = msg.id
    if (msg.method === 'ui/initialize') {
      assert.equal((msg.params as { protocolVersion: string }).protocolVersion, MCP_APPS_PROTOCOL_VERSION)
      host.deliverFromHost({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_APPS_PROTOCOL_VERSION,
          hostInfo: { name: 'Tuanjie Cowork', version: '2.4.1' },
          hostCapabilities: {},
          hostContext: { theme: 'dark', 'codely.appVisible': true },
        },
      })
      return
    }
    if (msg.method === 'resources/subscribe') {
      assert.deepEqual(msg.params, { uri: EVENTS_RESOURCE_URI })
      host.deliverFromHost({ jsonrpc: '2.0', id, result: {} })
      return
    }
    if (msg.method === 'ui/open-link') {
      openedLinks.push((msg.params as { url: string }).url)
      host.deliverFromHost({ jsonrpc: '2.0', id, result: {} })
      return
    }
    if (msg.method === 'tools/call') {
      const params = msg.params as { name: string; arguments: Record<string, unknown> }
      if (params.name === SET_VISIBILITY_TOOL) {
        visibilityReports.push(Boolean(params.arguments.visible))
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { visible: params.arguments.visible } }) }] },
        })
        return
      }
      if (params.name === POLL_EVENTS_TOOL) {
        pollCount++
        let payload: unknown
        if (pollCount === 1) {
          payload = { ok: true, data: { cursor: 10, epoch: 'epoch-1', reset: false, events: [] } }
        } else if (pollCount === 2) {
          payload = { ok: true, data: { cursor: 12, epoch: 'epoch-1', reset: false, events: [{ event: 'state', data: 'connected' }] } }
        } else {
          // Simulate broker restart: cursor drops from 12 down to 1 with new epoch + reset=true
          payload = { ok: true, data: { cursor: 1, epoch: 'epoch-2', reset: true, events: [] } }
        }
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
        })
        return
      }
      if (params.name === toMcpToolName('chat.getBootstrap')) {
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { status: 'signedOut' } }) }] },
        })
        return
      }
      if (params.name === toMcpToolName('chat.getImageData')) {
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({ ok: false, error: 'too busy', code: 'rate_limited', retryAfterMs: 1500 }),
            }],
          },
        })
      }
    }
  })

  try {
    await host.adapter.ready
    assert.ok(host.sent.some(m => m.method === 'ui/notifications/initialized'))
    assert.equal(host.adapter.getTheme(), 'dark')
    assert.equal(host.adapter.getDiagnostics().handshakeReady, true)
    assert.equal(host.adapter.getDiagnostics().subscribed, true)
    assert.equal(host.adapter.getDiagnostics().visible, true)
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(visibilityReports, [true])

    const boot = await host.adapter.orca.plugin.request('chat.getBootstrap')
    assert.deepEqual(boot, { status: 'signedOut' })

    // Rate limit metadata preserved for mediaRequest retry logic
    await assert.rejects(
      () => host.adapter.orca.plugin.request('chat.getImageData', { mediaId: 'm1', offset: 0 }),
      (err: Error & { code?: string; retryAfterMs?: number }) =>
        err.message === 'too busy' && err.code === 'rate_limited' && err.retryAfterMs === 1500,
    )

    // Real-time event delivery via notifications/resources/updated
    const received: ChatEvent[] = []
    host.adapter.orca.plugin.on('chat', ev => received.push(ev))
    host.deliverFromHost({
      jsonrpc: '2.0',
      method: 'notifications/resources/updated',
      params: { uri: EVENTS_RESOURCE_URI },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(received, [{ event: 'state', data: 'connected' }])
    assert.equal(host.adapter.getDiagnostics().eventCursor, 12)
    assert.equal(host.adapter.getDiagnostics().eventEpoch, 'epoch-1')
    assert.equal(host.adapter.getDiagnostics().pushNotificationCount, 1)

    // Broker restart / epoch reset must reset eventCursor downward and emit reload
    host.deliverFromHost({
      jsonrpc: '2.0',
      method: 'notifications/resources/updated',
      params: { uri: EVENTS_RESOURCE_URI },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(host.adapter.getDiagnostics().eventCursor, 1)
    assert.equal(host.adapter.getDiagnostics().eventEpoch, 'epoch-2')
    assert.equal(host.adapter.getDiagnostics().pushNotificationCount, 2)
    assert.deepEqual(received.at(-1), { event: 'reload', data: null })

    // Host visibility transitions (codely.appVisible) report to broker and trigger reload on resume
    host.deliverFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { theme: 'light', 'codely.appVisible': false },
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(host.adapter.getDiagnostics().visible, false)
    assert.equal(visibilityReports.at(-1), false)

    const countBeforeShow = received.length
    host.deliverFromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/host-context-changed',
      params: { 'codely.appVisible': true },
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(host.adapter.getDiagnostics().visible, true)
    assert.equal(visibilityReports.at(-1), true)
    assert.ok(received.slice(countBeforeShow).some(e => e.event === 'reload'))

    // Theme changes from external event
    const seenThemes: ThemeMode[] = []
    host.adapter.orca.on('theme', t => seenThemes.push(t.colorScheme))
    host.emitExternalTheme('dark')
    assert.deepEqual(seenThemes, ['light', 'dark'])

    // External link opening
    await host.adapter.orca.shell!.openExternal('https://example.com/docs')
    assert.deepEqual(openedLinks, ['https://example.com/docs'])

    // Storage round-trip
    await host.adapter.orca.storage.set('chat:inlineImages', true)
    assert.equal(await host.adapter.orca.storage.get('chat:inlineImages'), true)
    await host.adapter.orca.storage.delete('chat:inlineImages')
    assert.equal(await host.adapter.orca.storage.get('chat:inlineImages'), undefined)
  } finally {
    host.adapter.dispose()
  }
})

test('HostAdapter visible-state safety-net poll catches events even if push notifications are dropped', async () => {
  const host = createFakeHost({ fallbackPollMs: 60 })
  let pollCalls = 0
  host.setHandler(msg => {
    const id = msg.id
    if (msg.method === 'ui/initialize') {
      host.deliverFromHost({
        jsonrpc: '2.0',
        id,
        result: { protocolVersion: MCP_APPS_PROTOCOL_VERSION, hostContext: { 'codely.appVisible': true } },
      })
      return
    }
    if (msg.method === 'resources/subscribe') {
      host.deliverFromHost({ jsonrpc: '2.0', id, result: {} })
      return
    }
    if (msg.method === 'tools/call') {
      const params = msg.params as { name: string }
      if (params.name === SET_VISIBILITY_TOOL) {
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { visible: true } }) }] },
        })
        return
      }
      if (params.name === POLL_EVENTS_TOOL) {
        pollCalls++
        const events = pollCalls === 2 ? [{ event: 'state', data: 'reconnecting' }] : []
        host.deliverFromHost({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { cursor: pollCalls, epoch: 'e1', reset: false, events } }) }] },
        })
      }
    }
  })

  try {
    const received: ChatEvent[] = []
    host.adapter.orca.plugin.on('chat', ev => received.push(ev))
    await host.adapter.ready
    await new Promise(resolve => setTimeout(resolve, 1200))
    assert.ok(received.some(e => e.event === 'state' && e.data === 'reconnecting'), 'safety-net poll should drain missed events')
  } finally {
    host.adapter.dispose()
  }
})
