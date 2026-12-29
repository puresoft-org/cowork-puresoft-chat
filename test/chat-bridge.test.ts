import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { McpChatServer } from '../src/mcp-server.ts'
import { SecureDataStore } from '../src/secure-store.ts'
import { toMcpToolName, type ChatMethod, type JsonRpcSuccess } from '../src/types.ts'
import { ChatCache } from '../vendor/chat-core/chat-cache.ts'
import { PuresoftUserClient } from '../vendor/chat-core/sdk/user.ts'
import type { ConversationSummary, Message, User } from '../vendor/chat-core/sdk/types.ts'

const me = { id: 'me', username: 'myself', display_name: '本人', type: 'human' } as User
const room = { id: 'c', type: 'group', title: '群', members: [], last_seq: 0,
  last_read_seq: 0, last_message: null, unread_count: 0 } as unknown as ConversationSummary
const former = { user_id: 'left', username: 'member2', display_name: '🦐哥', type: 'human' } as const
function message(seq: number): Message {
  return {
    id: 'm' + seq, conversation_id: room.id, seq, client_msg_id: 'client-' + seq, sender_id: me.id, sender: me,
    type: 'text', status: 'normal', content: '@member2', mentions: [{ ...former }], media: [],
    reply_to: null, reply_to_id: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  }
}

test('Cowork MCP discards interrupted video chunks, uploads original bytes, and relays a single hydrated reply', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cowork-upload-'))
  const bytes = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(66000, 9)])
  const requests: unknown[] = []
  const server = new McpChatServer({
    store: new SecureDataStore({ dataDir: dir, cipher: false, hardenAcl: async () => {} }),
    loadAppHtml: () => '', sendNotification() {},
    createUserClient: options => new PuresoftUserClient({
      ...options, socketFactory: () => ({ close() {}, send() {} }) as unknown as WebSocket,
      async fetch(url, init = {}) {
        const path = String(url).split('/api/v1').pop()
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
        switch (path) {
          case '/auth/login-key': return Response.json({ user: me, access_token: 'test', refresh_token: 'test' })
          case '/me': return Response.json({ user: me })
          case '/friends': return Response.json({ friends: [] })
          case '/friends/requests': return Response.json({ incoming: [], outgoing: [] })
          case '/bots': return Response.json({ bots: [] })
          case '/conversations': return Response.json({ conversations: [room] })
          case '/media/presign':
            assert.deepEqual(body, { kind: 'video', mime_type: 'video/webm', filename: 'clip.webm', size_bytes: bytes.length })
            return Response.json({ media_id: 'clip', upload_url: 'https://example.invalid/put' })
          case 'https://example.invalid/put':
            assert.equal(init.method, 'PUT')
            assert.ok(!new Headers(init.headers).has('authorization'))
            assert.deepEqual(body, bytes)
            return new Response(null, { status: 204 })
          case '/media/clip/complete': return Response.json({ media: { id: 'clip' } })
          case '/conversations/c/messages':
            requests.push(body)
            return Response.json({ message: { ...message(2), ...body, reply_to: { ...message(1), sender_name: '本人' } } })
          default: assert.fail('Unexpected request ' + path)
        }
      },
    }),
  })
  let rpcId = 0
  async function rpc(name: ChatMethod, args: object) {
    const response = await server.handleMessage({
      jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: toMcpToolName(name), arguments: args },
    }) as JsonRpcSuccess
    const { content } = response.result as { content: { text: string }[] }
    const envelope = JSON.parse(content[0].text)
    if (!envelope.ok) throw new Error(envelope.error)
    return envelope.data
  }
  try {
    await rpc('chat.loginKey', { accessKey: 'psc_fixture' })
    const part = { convId: room.id, uploadId: 'video', filename: 'clip.webm', mimeType: 'video/webm',
      data: bytes.subarray(0, 36000).toString('base64'), offset: 0, final: false }
    const last = { ...part, offset: 36000, data: bytes.subarray(36000).toString('base64'), final: true }
    await assert.rejects(rpc('chat.uploadSticker', part))
    await assert.rejects(rpc('chat.uploadAttachment', { ...part, final: true, mimeType: 'video/mp4' }), /视频类型不匹配/)
    await rpc('chat.uploadAttachment', part)
    await rpc('chat.discardUpload', { uploadId: part.uploadId })
    await assert.rejects(rpc('chat.uploadAttachment', last), /重新发送附件/)
    await rpc('chat.uploadAttachment', part)
    assert.equal(await rpc('chat.uploadAttachment', last), 'clip')
    assert.deepEqual(requests, [])
    const payload = { type: 'video', content: '@member2 配文', client_msg_id: 'client-2', reply_to_id: 'm1', media_ids: ['clip'] }
    const sent = await rpc('chat.sendMessage', { convId: room.id, payload })
    assert.deepEqual(requests, [payload])
    assert.deepEqual(sent.mentions, [former])
    assert.deepEqual(sent.reply_to.mentions, [former])
    const page = await rpc('chat.cachedMessages', { convId: room.id })
    assert.equal(page.messages[0].client_msg_id, payload.client_msg_id)
    assert.deepEqual(page.messages[0].mentions, [former])
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('persisted history keeps confirmation IDs and departed mentions, applies renames and redacts recalled quotes', async () => {
  const values = new Map()
  const cache = () => new ChatCache({
    async get(key) { return values.get(key) },
    async set(key, value) { values.set(key, value) },
    async delete(key) { values.delete(key) },
  }, 'https://example.invalid', me.id)
  const current = cache()
  current.update(me, [{ ...room }], [])
  current.select(room.id)
  current.receive({ ...message(2), reply_to: { ...message(1), sender_name: '本人' } })
  current.receive(message(1))
  current.userUpdated({ ...former, id: former.user_id, display_name: '新昵称', bio: '', avatar_url: null })
  await current.close(false)
  const restored = cache()
  await restored.restore()
  const rows = restored.select(room.id)
  assert.deepEqual(rows.map(row => row.client_msg_id), ['client-1', 'client-2'])
  const expected = [{ ...former, display_name: '新昵称' }]
  assert.deepEqual(restored.rooms[0].last_message?.mentions, expected)
  assert.deepEqual(rows[0].mentions, expected)
  assert.deepEqual(rows[1].reply_to?.mentions, expected)
  restored.recall(room.id, 'm1')
  const redacted = restored.select(room.id)
  assert.equal(redacted[0].mentions, undefined)
  assert.equal(redacted[1].reply_to?.mentions, undefined)
  assert.deepEqual(redacted[1].mentions, expected)
  await restored.close(true)
})
