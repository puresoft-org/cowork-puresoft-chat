import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

// Mount the shipped app in a sandboxed iframe and exercise the real Cowork
// postMessage adapter. Control HTTP and push ordering without a live account.
const html = await readFile(new URL('../bundle/app.html', import.meta.url), 'utf8')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const me = { id: 'me', username: 'myself', display_name: '本人', type: 'human' }
const bot = { user_id: 'bot', username: 'dali_4', display_name: '大力 4 号', type: 'bot' }
const peer = { user_id: 'peer', username: 'member2', display_name: '大力 4 号', type: 'human' }
const now = new Date().toISOString()
const first = {
  id: 'one', seq: 1, sender: { ...bot, id: 'bot' }, sender_id: 'bot', conversation_id: 'group',
  content: '请@myself看下 @member2', mentions: [{ ...me, user_id: me.id }, peer],
  type: 'text', media: [], status: 'normal', created_at: now, updated_at: now,
}
const group = {
  id: 'group', title: '测试群', type: 'group', last_message: first, last_seq: 1,
  unread_count: 1, last_read_seq: 0, members: [peer, bot, { ...me, user_id: me.id }], updated_at: now,
}
const dm = { ...group, type: 'dm', id: 'dm', title: '单聊', last_message: null, last_seq: 0, unread_count: 0 }
const posts = []
const events = []
const uploads = []
const errors = []
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGNoWL0MD2IYlcaGAPMNtaW1v1hDAAAAAElFTkSuQmCC'
function tool(name, args) {
  switch (name) {
    case 'getCachedBootstrap': return null
    case 'getBootstrap': return {
      status: 'signedIn', me, conversations: [group, dm], ws: 'connected',
      friends: [], incoming: [], outgoing: [], bots: [],
    }
    case 'cachedMessages':
    case 'listMessages':
    case 'syncRoom': return { messages: args.convId === group.id ? [first] : [], has_more: false }
    case 'pollEvents': return { epoch: 'fixture', cursor: events.length, events: events.slice(args.afterSeq) }
    case 'markRead': return { last_read_seq: args.seq }
    case 'setVisibility':
    case 'sendTyping': return true
    case 'listStickers': return [{ id: 'sticker', media_id: 'sticker-media', label: '贴纸' }]
    case 'getImageData': return { data: png, total: png.length }
    case 'uploadAttachment': return new Promise(resolve => uploads.push({ ...args, resolve }))
    case 'sendMessage': return new Promise((resolve, reject) => posts.push({ ...args, resolve, reject }))
    default: errors.push('Unexpected RPC ' + name)
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 440, height: 780 }, locale: 'zh-CN', offline: true })
  page.setDefaultTimeout(5000)
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }))
  await page.goto('http://localhost/')
  page.on('pageerror', error => errors.push(String(error)))
  await page.exposeFunction('request', async (name, args) => {
    try { return { ok: true, data: await tool(name.replace(/^puresoft_chat_/, ''), args) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  await page.evaluate(source => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0'
    window.addEventListener('message', async ({ data, source }) => {
      if (source !== frame.contentWindow || !data?.id) return
      const { id, method, params } = data
      let result = {}
      if (method === 'ui/initialize') result = { protocolVersion: params.protocolVersion }
      if (method === 'tools/call') {
        const envelope = await window.request(params.name, params.arguments)
        result = { content: [{ type: 'text', text: JSON.stringify(envelope) }] }
      }
      source.postMessage({ jsonrpc: '2.0', id, result }, '*')
    })
    frame.srcdoc = source
    document.body.append(frame)
  }, html)
  const app = page.frameLocator('iframe')
  const input = app.locator('textarea#input')
  const list = app.locator('#list')
  const flow = app.locator('#flow')
  const outgoing = flow.locator('.outgoing')
  const focus = () => input.evaluate(el => document.activeElement === el && !el.readOnly && !el.disabled)
  const push = async event => {
    events.push(event)
    await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({
      jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'puresoft://events' },
    }, '*'))
  }
  const pending = async (queue, index) => {
    for (let attempt = 0; !queue[index] && attempt < 100; attempt++) await page.waitForTimeout(20)
    assert.ok(queue[index], 'Expected pending call #' + index + ' ' + errors)
    return queue[index]
  }
  await list.locator('.mentionAlert').waitFor()
  assert.match(await list.innerText(), /\[有人@我\] 请@本人看下 @大力 4 号/)
  assert.equal(await list.locator('.conversation .avatar').count(), 2)
  await list.getByText(group.title).click()
  await flow.locator('.mention-self[title="@myself"]').waitFor()
  assert.equal(await app.locator('.roomHead .avatar, #flow .avatar').count(), 0)
  const sender = flow.locator('button.sender')
  const toggle = flow.locator('.foldTurn')
  assert.equal(await sender.textContent(), bot.display_name)
  assert.equal(await sender.evaluate(el => getComputedStyle(el).fontSize), '12px')
  assert.equal(await flow.locator('.meta').evaluate(el => el.offsetHeight), 18)
  await input.fill('foo@bar')
  assert.equal(await app.locator('#mentions').isVisible(), false)
  await input.fill('请@大力')
  const menu = app.locator('#mentions .candidate')
  assert.deepEqual(await menu.locator('small').allTextContents(), ['@dali_4', '@member2'])
  assert.equal(await menu.locator('.avatar').count(), 0)
  await menu.first().click()
  assert.equal(await input.inputValue(), '请@大力 4 号 ')
  await input.press('Backspace')
  await input.press('Backspace')
  assert.equal(await input.inputValue(), '请')
  await sender.click()
  assert.equal(await input.inputValue(), '请@大力 4 号 ')
  assert.ok(await focus())
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await toggle.click()
  assert.equal(await flow.locator('.turnItems').isVisible(), false)
  await toggle.click()
  assert.equal(await flow.locator('.turnItems').isVisible(), true)
  await input.press('Enter')
  const one = await pending(posts, 0)
  assert.equal(one.payload.content, '请@dali_4 ')
  assert.ok(!('mentions' in one.payload))
  assert.equal(await outgoing.locator('.mention').textContent(), '@大力 4 号')
  assert.equal(await outgoing.locator('.delivery').evaluate(el => getComputedStyle(el, '::before').animationName), 'spin')
  assert.ok(await focus())
  await input.fill('第二条')
  await app.locator('#send').click()
  const two = await pending(posts, 1)
  assert.ok(await focus())
  assert.equal(await input.inputValue(), '')
  const ack = (post, seq) => ({ ...first, ...post.payload, id: 'm' + seq, seq, sender: me, sender_id: me.id, mentions: [bot] })
  const later = ack(two, 3)
  await push({ event: 'message.new', data: { conversation_id: group.id, message: later } })
  await flow.locator('article[data-seq="3"]').waitFor()
  two.reject(new Error('timeout'))
  one.resolve(ack(one, 2))
  await outgoing.waitFor({ state: 'detached' })
  assert.deepEqual(await flow.locator('article').evaluateAll(nodes => nodes.map(n => n.dataset.seq)), ['1', '2', '3'])
  assert.equal(await flow.locator('.mine .sender, .avatar').count(), 0)
  await push({ event: 'user.updated', data: { user: { ...bot, id: 'bot', display_name: '新名字' } } })
  await flow.getByText('@新名字', { exact: true }).waitFor()
  assert.equal(await sender.textContent(), '新名字')
  await push({ event: 'friend.updated', data: { friend: { ...peer, remark: '🦐哥' } } })
  await flow.getByText('@🦐哥', { exact: true }).waitFor()
  await input.fill('@member')
  await input.press('Enter')
  await app.locator('#express').click()
  await app.locator('#stickerTab').click()
  await app.locator('.stickerTile').click()
  const sticker = await pending(posts, 2)
  assert.equal(sticker.payload.type, 'sticker')
  assert.equal(await input.inputValue(), '@🦐哥 ')
  await app.locator('#back').click()
  await list.locator('.conversation').nth(1).click()
  assert.equal(await input.inputValue(), '')
  assert.equal(await outgoing.count(), 0)
  sticker.reject(new Error('timeout'))
  await app.locator('#back').click()
  await list.getByText(group.title).click()
  assert.equal(await input.inputValue(), '@🦐哥 ')
  await outgoing.getByText('重试').click()
  const retry = await pending(posts, 3)
  assert.deepEqual(retry.payload, sticker.payload)
  retry.reject(new Error('timeout'))
  await outgoing.getByText('删除').click()
  assert.equal(await outgoing.count(), 0)
  await app.locator('#picker').setInputFiles(['a', 'b'].map(name => ({
    name: name + '.png', mimeType: 'image/png', buffer: Buffer.from(png.split(',')[1], 'base64'),
  })))
  await input.press('Enter')
  const upload = await pending(uploads, 0)
  assert.ok(await focus())
  assert.equal(await outgoing.locator('.attachment').count(), 2)
  await input.fill('正在上传也能发送')
  await input.press('Enter')
  assert.equal((await pending(posts, 4)).payload.content, '正在上传也能发送')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: '拼音', selectionStart: 2, selectionEnd: 2 })
  upload.resolve('image-a')
  const nextUpload = await pending(uploads, 1)
  nextUpload.resolve('image-b')
  const images = await pending(posts, 5)
  assert.deepEqual(images.payload.media_ids, ['image-a', 'image-b'])
  assert.equal(images.payload.content, '@member2 ')
  images.reject(new Error('timeout'))
  await flow.locator('.failed').waitFor()
  assert.ok(await focus())
  assert.equal(await input.inputValue(), '拼音')
  await cdp.send('Input.insertText', { text: '下一条' })
  assert.equal(await input.inputValue(), '下一条')
  await app.locator('#picker').setInputFiles({
    name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from('1a45dfa3', 'hex'),
  })
  await input.press('Enter')
  const clip = await pending(uploads, 2)
  assert.equal(await input.inputValue(), '')
  assert.equal(await outgoing.locator('video').count(), 1)
  await input.fill('视频之后的草稿')
  await app.locator('#mediaMode').focus()
  clip.resolve('clip')
  const video = await pending(posts, 6)
  assert.equal(video.payload.type, 'video')
  assert.equal(video.payload.content, '下一条')
  assert.deepEqual(video.payload.media_ids, ['clip'])
  video.resolve(ack(video, 4))
  await outgoing.locator('video').waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), '视频之后的草稿')
  assert.ok(await app.locator('#mediaMode').evaluate(el => document.activeElement === el))
  assert.deepEqual(errors, [])
  console.log('PASS: bundled Cowork iframe, avatar-free headers, sender mentions, folding, nickname previews, IME, ACK ordering, retries, room drafts, stickers, multi-image and video sends')
} finally {
  await browser.close()
}
