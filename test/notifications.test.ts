import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ConversationSummary, Message } from '../vendor/chat-core/sdk/types.ts'
import { BackgroundToastNotifier, isMentioningUser, type ToastPayload } from '../src/notifications.ts'

function makeMessage(overrides: Partial<Message> & { id: string; conversation_id: string }): Message {
  return {
    seq: 1,
    client_msg_id: 'c-' + overrides.id,
    sender_id: 'u_other',
    sender: {
      id: 'u_other',
      username: 'alice',
      display_name: 'Alice',
      type: 'human',
      avatar_url: null,
    },
    type: 'text',
    content: 'hello',
    media: [],
    reply_to_id: null,
    reply_to: null,
    status: 'normal',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  }
}

function makeConv(id: string, type: 'dm' | 'group', title: string): ConversationSummary {
  return {
    id,
    type,
    title,
    avatar_url: null,
    last_seq: 1,
    last_read_seq: 0,
    unread_count: 0,
    last_message: null,
    members: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

test('isMentioningUser matches exact @username and @display_name boundaries', () => {
  const me = { username: 'usr', display_name: '小明' }
  assert.equal(isMentioningUser('@usr 看一下', me), true)
  assert.equal(isMentioningUser('你好 @USR！', me), true)
  assert.equal(isMentioningUser('请 @小明 确认', me), true)
  assert.equal(isMentioningUser('@usr2 你好', me), false)
  assert.equal(isMentioningUser('prefix@usr', me), false)
  assert.equal(isMentioningUser('没有艾特', me), false)
})

test('BackgroundToastNotifier handles DM, group @mention, visibility suppression, settings toggle, dedup and cooldown', async () => {
  let visible = false
  let enabled = true
  let currentNow = 10_000
  const delivered: ToastPayload[] = []

  const notifier = new BackgroundToastNotifier({
    hasVisibleClient: () => visible,
    isEnabled: async () => enabled,
    deliver: async payload => { delivered.push(payload) },
    now: () => currentNow,
    cooldownMs: 5_000,
    globalMinIntervalMs: 1_000,
  })

  notifier.updateBootstrap(
    { id: 'u_me', username: 'usr', display_name: '我' },
    [makeConv('dm_1', 'dm', 'Alice'), makeConv('grp_1', 'group', '示例群')],
  )

  // 1. DM while hidden -> triggers toast
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm1', conversation_id: 'dm_1', content: '在吗' }) },
  }), true)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].title, 'Puresoft · Alice')
  assert.equal(delivered[0].body, '在吗')

  // 2. Duplicate message ID -> suppressed even after cooldown
  currentNow += 10_000
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm1', conversation_id: 'dm_1', content: '在吗' }) },
  }), false)
  assert.equal(delivered.length, 1)

  // 3. Per-conversation cooldown suppresses rapid burst in same room
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm2', conversation_id: 'dm_1', content: '第二条' }) },
  }), true)
  assert.equal(delivered.length, 2)
  currentNow += 2_000 // < 5_000 cooldown
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm3', conversation_id: 'dm_1', content: '第三条' }) },
  }), false)
  assert.equal(delivered.length, 2)

  // 4. Group message WITHOUT @me -> ignored; WITH @me -> delivered (after global min interval)
  currentNow += 2_000
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'grp_1', message: makeMessage({ id: 'm4', conversation_id: 'grp_1', content: '大家好' }) },
  }), false)
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'grp_1', message: makeMessage({ id: 'm5', conversation_id: 'grp_1', content: '@usr 请看下 PR' }) },
  }), true)
  assert.equal(delivered.length, 3)
  assert.equal(delivered[2].title, 'Puresoft · 示例群')
  assert.equal(delivered[2].body, 'Alice: @usr 请看下 PR')

  // 5. Own message -> never triggers toast
  currentNow += 10_000
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm6', conversation_id: 'dm_1', sender_id: 'u_me', content: '我自己发的' }) },
  }), false)

  // 6. Streaming partial message ignored, final normal update delivered once
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm7', conversation_id: 'dm_1', status: 'streaming', content: '正在' }) },
  }), false)
  assert.equal(await notifier.handleEvent({
    event: 'message.update',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm7', conversation_id: 'dm_1', status: 'normal', content: '完整回复' }) },
  }), true)
  assert.equal(delivered.length, 4)
  assert.equal(delivered[3].body, '完整回复')

  // 7. Visible client suppresses toast
  currentNow += 10_000
  visible = true
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm8', conversation_id: 'dm_1', content: '可见时到达' }) },
  }), false)
  assert.equal(delivered.length, 4)

  // 8. Settings notifications: false suppresses toast even when hidden
  visible = false
  enabled = false
  currentNow += 10_000
  assert.equal(await notifier.handleEvent({
    event: 'message.new',
    data: { conversation_id: 'dm_1', message: makeMessage({ id: 'm9', conversation_id: 'dm_1', content: '关闭通知' }) },
  }), false)
  assert.equal(delivered.length, 4)
})

test('Cowork alerts use mention IDs and live labels and leave code, links and other identities alone', async () => {
  const delivered: string[] = []
  const notifier = new BackgroundToastNotifier({
    hasVisibleClient: () => false,
    isEnabled: async () => true,
    deliver: async payload => { delivered.push(payload.body) },
    cooldownMs: 0, globalMinIntervalMs: 0,
  })
  const me = { id: 'u_me', username: 'member2', display_name: '🦐哥' }
  const self = { user_id: me.id, username: me.username, display_name: '旧名', type: 'human' } as const
  const bot = { user_id: 'b', username: 'dali_4', display_name: '大力 4 号', type: 'bot' } as const
  const former = { ...bot, user_id: 'gone', username: 'former', display_name: '已离开' }
  const group = makeConv('group', 'group', '测试群')
  group.members.push({ ...bot, role: 'member', online: true, avatar_url: null, last_read_seq: 1 })
  notifier.updateBootstrap(me, [group], [{ ...bot, remark: ' 小助手 ', online: true }])
  let seq = 0
  const send = (content: string, mentions?: Message['mentions']) => notifier.handleEvent({
    event: 'message.new', data: { conversation_id: group.id,
      message: makeMessage({ conversation_id: group.id, id: String(++seq), content, mentions }) },
  })
  for (const text of ['`@member2`', '~~~\n@🦐哥\n~~~', '[@member2](https://x)', 'https://x/@member2', '@@member2']) {
    assert.equal(await send(text), false)
  }
  assert.equal(await send('@member2', [bot]), false)
  assert.equal(await send('请@MEMBER2确认'), true)
  assert.equal(await send('@member2 @dali_4 @former `@member2`', [self, bot, former]), true)
  await notifier.handleEvent({ event: 'user.updated', data: {
    user: { ...bot, id: bot.user_id, display_name: '新昵称', bio: '', avatar_url: null },
  } })
  await notifier.handleEvent({ event: 'friend.updated', data: {
    friend: { ...bot, remark: ' ', bio: '', created_at: '', avatar_url: null, online: true },
  } })
  assert.equal(await send('@dali_4 确认', [bot, self]), true)
  assert.deepEqual(delivered, [
    'Alice: 请@MEMBER2确认',
    'Alice: @🦐哥 @小助手 @已离开 `@member2`',
    'Alice: @新昵称 确认',
  ])
  assert.equal(group.members[0].display_name, '大力 4 号')
})
