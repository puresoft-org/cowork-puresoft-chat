import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

// Mount the shipped app in a sandboxed iframe and exercise the real Cowork
// postMessage adapter. Control HTTP and push ordering without a live account.
const html = await readFile(new URL('../bundle/app.html', import.meta.url), 'utf8')
// Six-second solid-colour WebMs at 32x24 and 64x48 let Chrome really decode,
// seek and switch clips without a server, codecs package or external tools.
const webm = async variant => {
  const bytes = await readFile(new URL('../test/fixtures/' + variant + '.webm', import.meta.url))
  return { data: bytes.toString('base64'), total: bytes.length }
}
const movies = { preview: await webm('preview'), original: await webm('original') }
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-in-memory-clipboard'] })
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
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const calls = []
const addedStickers = []
const delayed = new Set()
const originals = []
const videoReads = []
const released = []
function both(id, kind = 'image') {
  return {
    id, kind, url: 'https://media.invalid/' + id, preview_url: 'https://media.invalid/small/' + id,
    compression_status: 'ready', mime_type: kind === 'video' ? 'video/webm' : 'image/gif',
    compressed_mime_type: kind === 'video' ? 'video/webm' : 'image/png',
  }
}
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
    case 'listStickers': return [{ id: 'sticker', media_id: 'sticker-media', label: '贴纸', media: both('sticker-media', 'sticker') }]
    case 'saveSticker': addedStickers.push(args.mediaId); return { already_exists: false }
    case 'getImageData': {
      calls.push(args)
      const data = args.variant === 'preview'
        ? args.mediaId === 'still' ? gif : png
        : args.mediaId === 'still' ? png : gif
      const result = { data, total: data.length }
      if (args.variant === 'original' && delayed.has(args.mediaId)) {
        return new Promise(resolve => originals.push({ ...args, finish: () => resolve(result) }))
      }
      return result
    }
    case 'getVideoUrl': return 'https://media.invalid/movie'
    case 'getVideoData': {
      calls.push(args)
      if (args.variant === 'preview') return movies.preview
      return new Promise(resolve => videoReads.push({ ...args, finish: () => resolve(movies.original) }))
    }
    case 'releaseVideo': released.push(args.transferId); return null
    case 'uploadAttachment': return new Promise(resolve => uploads.push({ ...args, resolve }))
    case 'sendMessage': return new Promise((resolve, reject) => posts.push({ ...args, resolve, reject }))
    default: errors.push('Unexpected RPC ' + name)
  }
}

async function verifyTypingLayout(page, app, push) {
  // Keep a nonzero scrollTop even when reading above the latest message.
  for (let seq = 8; seq <= 40; seq++) {
    const message = { ...first, id: 'history-' + seq, seq, content: '聊天记录 ' + seq, mentions: [] }
    await push({ event: 'message.new', data: { conversation_id: group.id, message } })
  }
  await app.locator('#flow article[data-seq="40"]').waitFor()
  const history = app.locator('#history')
  const typing = app.locator('#typing')
  const type = name => push({ event: 'typing', data: {
    conversation_id: group.id, user_id: peer.user_id, display_name: name, is_typing: !!name,
  } })
  // The wire event has one display_name. Simulate a long list of names in that field.
  const names = Array.from({ length: 30 }, (_, i) => '群成员' + i).join('、')
  const layout = () => history.evaluate(async list => {
    // Let resize observers and scrolling settle before comparing unrounded CSS pixels.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const header = document.querySelector('.roomHead').getBoundingClientRect()
    const subtitle = Array.from(document.querySelectorAll('.roomHead small'))
      .find(el => el.checkVisibility()).getBoundingClientRect()
    const input = document.querySelector('#input').getBoundingClientRect()
    const last = Array.from(list.querySelectorAll('#flow article')).at(-1).getBoundingClientRect()
    const rect = list.getBoundingClientRect()
    return {
      headerTop: header.top, headerHeight: header.height,
      subtitleTop: subtitle.top, subtitleHeight: subtitle.height,
      historyTop: rect.top, historyHeight: rect.height, scrollTop: list.scrollTop,
      fromBottom: list.scrollHeight - list.clientHeight - list.scrollTop, lastBottom: last.bottom,
      inputTop: input.top, inputHeight: input.height,
    }
  })
  for (const width of [340, 960]) {
    await page.setViewportSize({ width, height: 640 })
    for (const offset of [0, 120]) {
      await history.evaluate((list, offset) => {
        list.scrollTop = list.scrollHeight - list.clientHeight - offset
      }, offset)
      const baseline = await layout()
      assert.ok(baseline.scrollTop > 0)
      assert.equal(baseline.fromBottom, offset)
      const check = async (id, text) => {
        await app.locator('#' + id).and(app.getByText(text, { exact: true })).waitFor()
        assert.deepEqual(await layout(), baseline, width + 'px, offset ' + offset + ', ' + id)
        assert.deepEqual(await app.locator('.roomHead small:visible').evaluateAll(nodes => nodes.map(n => n.id)), [id])
      }
      await check('roomInfo', '3 位成员')
      await type('小李')
      await check('typing', '小李 正在输入…')
      assert.equal(await typing.evaluate(el => getComputedStyle(el, '::before').animationName), 'spin')
      await type(names)
      await check('typing', names + ' 正在输入…')
      assert.ok(await typing.evaluate(el => {
        const style = getComputedStyle(el)
        return el.scrollWidth > el.clientWidth && style.whiteSpace === 'nowrap' &&
          style.overflow === 'hidden' && style.textOverflow === 'ellipsis'
      }))
      await push({ event: 'state', data: 'disconnected' })
      await check('roomState', '本机离线')
      assert.equal(await typing.textContent(), names + ' 正在输入…')
      await type('')
      await app.locator('#typing:empty').waitFor({ state: 'attached' })
      await check('roomState', '本机离线')
      await push({ event: 'state', data: 'connected' })
      await check('roomInfo', '3 位成员')
      await type('小李')
      await check('typing', '小李 正在输入…')
      await type('')
      await check('roomInfo', '3 位成员')
    }
    console.log('PASS: ' + width + 'px room subtitles, 0px shift at bottom and in scrollback')
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 440, height: 780 }, locale: 'zh-CN', offline: true })
  page.setDefaultTimeout(5000)
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.route('http://localhost/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }))
  await page.goto('http://localhost/')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost' })
  page.on('pageerror', error => errors.push(String(error)))
  await page.exposeFunction('request', async (name, args) => {
    try { return { ok: true, data: await tool(name.replace(/^puresoft_chat_/, ''), args) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  await page.evaluate(source => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-downloads')
    frame.allow = 'clipboard-write *'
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
  assert.equal(calls.find(r => r.mediaId === 'sticker-media').variant, 'preview')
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

  // Read back the result in Chrome's parent page. The opaque app frame only gets write access.
  const message = {
    ...first, id: 'incoming', seq: 5, content: '', type: 'image', sender_id: peer.user_id,
    sender: { ...peer, id: peer.user_id }, media: [
      { ...both('still'), filename: 'still.png', mime_type: 'image/png', size_bytes: Buffer.from(png.split(',')[1], 'base64').length },
      { ...both('motion'), filename: 'motion.gif' },
    ],
  }
  await push({ event: 'message.new', data: { conversation_id: group.id, message } })
  const gallery = flow.locator('article[data-seq="5"] .gallery')
  const preview = app.locator('#preview[open]')
  const more = preview.getByRole('button', { name: '更多操作' })
  const actions = preview.getByRole('menu', { name: '更多操作' })
  const copy = actions.getByRole('menuitem', { name: '复制图片', exact: true })
  const save = actions.getByRole('menuitem', { name: '保存原文件' })
  const addSticker = actions.getByRole('menuitem', { name: '存为表情包' })
  async function openActions() {
    await more.click()
    await actions.waitFor()
    assert.equal(await more.getAttribute('aria-expanded'), 'true')
  }
  async function checkDismissed() {
    assert.equal(await more.getAttribute('aria-expanded'), 'false')
    assert.ok(await actions.isHidden())
  }
  const copied = preview.getByText('已复制', { exact: true })
  async function checkCopy(trigger, size) {
    await trigger()
    await copied.waitFor()
    await checkDismissed()
    assert.deepEqual(await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read()
      const bitmap = await createImageBitmap(await item.getType('image/png'))
      const result = [item.types, bitmap.width, bitmap.height]
      bitmap.close()
      return result
    }), [['image/png'], size, size])
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
  }
  delayed.add('still')
  await gallery.locator('.fileTile').first().click()
  const full = preview.locator('img')
  const firstRead = await pending(originals, 0)
  assert.equal(firstRead.mediaId, 'still')
  assert.equal(await full.getAttribute('src'), gif)
  await full.evaluate(image => { window.photo = image })
  firstRead.finish()
  await preview.locator('img[src^="data:image/png"]').waitFor()
  assert.ok(await full.evaluate(image => window.photo === image))
  delayed.delete('still')
  await checkDismissed()
  assert.equal(await preview.locator('.lightbox-page').textContent(), '1 / 2')
  assert.deepEqual(await preview.locator('.lightbox-tools > button').evaluateAll(buttons =>
    buttons.map(button => button.title)), ['缩小', '还原为 100%', '放大', '更多操作', '关闭预览'])
  await openActions()
  assert.equal(await copy.getAttribute('aria-keyshortcuts'), 'Meta+C Control+C')
  assert.equal(await copy.locator('kbd').textContent(), process.platform === 'darwin' ? '⌘C' : 'Ctrl+C')
  assert.ok(await copy.evaluate(el => document.activeElement === el))
  await page.keyboard.press('ArrowDown')
  assert.ok(await save.evaluate(el => document.activeElement === el))
  await page.keyboard.press('Escape')
  await checkDismissed()
  assert.ok(await more.evaluate(el => document.activeElement === el))
  await openActions()
  await preview.locator('.lightbox-frame').click({ position: { x: 8, y: 8 } })
  await checkDismissed()
  await openActions()
  await addSticker.click()
  await preview.getByText('已存为表情包').waitFor()
  assert.deepEqual(addedStickers, ['still'])
  await checkDismissed()
  await preview.getByRole('button', { name: '放大' }).click()
  await openActions()
  await checkCopy(() => copy.click(), 10)
  await app.locator('#mediaMode').click()
  await gallery.locator('.photo img').nth(1).waitFor()
  assert.deepEqual(await gallery.locator('.photo img').evaluateAll(nodes => nodes.map(img => img.src)), [gif, png])
  delayed.add('motion')
  const motion = gallery.locator('.photo').last()
  await motion.click()
  const stale = await pending(originals, 1)
  assert.equal(await full.getAttribute('src'), png)
  await openActions()
  await page.keyboard.press('ArrowLeft')
  await preview.getByRole('button', { name: '下一张' }).waitFor()
  await checkDismissed()
  await preview.locator('img[src^="data:image/png"]').waitFor()
  stale.finish()
  await preview.getByRole('button', { name: '下一张' }).click()
  const saving = await pending(originals, 2)
  assert.equal(await preview.locator('.lightbox-page').textContent(), '2 / 2')
  await openActions()
  const download = page.waitForEvent('download')
  await save.click()
  await checkDismissed()
  assert.equal(await full.getAttribute('src'), png)
  saving.finish()
  const saved = await download
  assert.equal(saved.suggestedFilename(), 'motion.gif')
  assert.deepEqual(await readFile(await saved.path()), Buffer.from(gif.split(',')[1], 'base64'))
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await motion.click()
  const copyingOriginal = await pending(originals, 3)
  assert.equal(await full.getAttribute('src'), png)
  await checkCopy(async () => {
    await page.keyboard.press('Control+c')
    await preview.getByText('复制中…').waitFor()
    copyingOriginal.finish()
  }, 1)
  delayed.delete('motion')
  await gallery.locator('.photo').first().click()
  await more.waitFor()
  await page.setViewportSize({ width: 280, height: 640 })
  assert.ok(await preview.evaluate(el => {
    const tools = el.querySelector('.lightbox-tools')
    const controls = [tools, ...tools.querySelectorAll(':scope > button')]
    return controls.every(control => {
      const box = control.getBoundingClientRect()
      const style = getComputedStyle(control)
      return box.left >= 0 && box.right <= innerWidth && box.bottom <= el.querySelector('.lightbox-frame').getBoundingClientRect().top &&
        style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.color === 'rgb(255, 255, 255)'
    })
  }))
  assert.ok(await preview.evaluate(el => {
    const text = document.createElement('span')
    text.style.userSelect = 'text'
    text.textContent = '选中文字'
    el.append(text)
    document.getSelection().selectAllChildren(text)
    const allowed = document.getSelection().toString() === text.textContent &&
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true, cancelable: true }))
    text.remove()
    return allowed
  }))
  await openActions()
  assert.ok(await actions.evaluate(el => {
    const box = el.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && el.scrollWidth === el.clientWidth
  }))
  await checkCopy(() => page.keyboard.press('Meta+c'), 10)
  assert.ok(await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown',
    { key: 'c', ctrlKey: true, bubbles: true, cancelable: true }))))
  const card = {
    id: 'card', status: 'ready', kind: 'social_link', title: '图集', cover_media_id: 'cover',
    cover_url: 'https://media.invalid/cover', media: [{ ...both('album'), preview_url: undefined }],
  }
  const single = { ...message, seq: 6, id: 'card-row', media: [{ ...both('single'), preview_url: undefined,
    compression_status: 'pending' }], extend: { cards: [card] } }
  await push({ event: 'message.new', data: { conversation_id: group.id, message: single } })
  const row = flow.locator('article[data-seq="6"]')
  await row.locator('img[src^="data:image/gif"]').nth(2).waitFor()
  await row.evaluate(el => { window.cardRow = el })
  // A compression update need not change updated_at, text or status.
  const ready = { ...single, media: [both('single')], extend: { cards: [
    { ...card, cover_preview_url: 'https://media.invalid/small/cover', media: [both('album')] },
  ] } }
  await push({ event: 'message.update', data: { conversation_id: group.id, message: ready } })
  for (const id of ['single', 'cover', 'album']) {
    await row.locator('[data-id="' + id + '"] img[src^="data:image/png"]').waitFor()
    assert.deepEqual(calls.filter(r => r.mediaId === id).map(r => r.variant), ['original', 'preview'])
  }
  assert.ok(await row.evaluate(el => el === window.cardRow))
  await row.locator('.extendCard .photo').first().click()
  await preview.locator('img[src^="data:image/gif"]').waitFor()
  await openActions()
  assert.equal(await actions.getByRole('menuitem').count(), 2)
  assert.equal(await addSticker.count(), 0)
  await page.keyboard.press('Escape')
  await checkDismissed()
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  const movie = { ...message, seq: 7, id: 'movie', type: 'video', media: [both('movie', 'video')] }
  await push({ event: 'message.new', data: { conversation_id: group.id, message: movie } })
  const inline = flow.locator('article[data-seq="7"] .inlineVideo')
  await inline.scrollIntoViewIfNeeded()
  await inline.locator('video[src]').waitFor()
  assert.equal(await inline.locator('video').evaluate(async video => {
    if (!video.videoWidth) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }))
    return video.videoWidth
  }), 32)
  assert.deepEqual(calls.filter(r => r.mediaId === 'movie').map(r => r.variant), ['preview'])
  const player = app.locator('#videoPreview[open] video')
  const untilVideo = async condition => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await player.evaluate(condition)) return
      await page.waitForTimeout(20)
    }
    assert.fail('Unexpected video state for ' + condition)
  }
  await inline.click()
  const original = await pending(videoReads, 0)
  await untilVideo(v => v.videoWidth === 32 && !v.paused && v.currentTime > 0)
  await player.evaluate(v => { v.pause(); v.currentTime = 2; v.volume = .35; v.muted = true; v.playbackRate = 1.25 })
  const savingMovie = page.waitForEvent('download')
  await app.getByRole('button', { name: '保存原视频' }).click()
  original.finish()
  const movieFile = await savingMovie
  assert.equal(movieFile.suggestedFilename(), 'video.webm')
  assert.deepEqual(await readFile(await movieFile.path()), Buffer.from(movies.original.data, 'base64'))
  await untilVideo(v => v.videoWidth === 64)
  assert.deepEqual(await player.evaluate(v => [v.paused, v.currentTime, v.volume, v.muted, v.playbackRate]),
    [true, 2, .35, true, 1.25])
  await page.keyboard.press('Escape')
  await player.waitFor({ state: 'hidden' })
  await inline.click()
  const interrupted = await pending(videoReads, 1)
  await page.keyboard.press('Escape')
  await player.waitFor({ state: 'hidden' })
  assert.equal(await pending(released, 0), interrupted.transferId)
  await inline.click()
  const playing = await pending(videoReads, 2)
  interrupted.finish()
  await untilVideo(v => v.videoWidth === 32 && v.currentTime > .2 && !v.paused)
  playing.finish()
  await untilVideo(v => v.videoWidth === 64 && v.currentTime >= .2 && !v.paused)
  await page.keyboard.press('Escape')
  await app.locator('#videoPreview video:not([src])').waitFor({ state: 'attached' })

  await gallery.locator('.photo').last().click()
  await openActions()
  await copy.evaluate(() => {
    navigator.clipboard.write = () => new Promise((_, reject) => {
      window.denyWrite = () => reject(new DOMException('denied', 'NotAllowedError'))
    })
  })
  await copy.click()
  await checkDismissed()
  await openActions()
  assert.ok(await copy.isDisabled())
  await copy.evaluate(() => window.denyWrite())
  await preview.getByText(/无法复制图片/).waitFor()
  assert.ok(await copy.isEnabled())
  await preview.getByRole('button', { name: '关闭预览' }).click()
  await preview.waitFor({ state: 'hidden' })
  assert.equal(await app.locator('.roomHead .avatar, #flow .avatar').count(), 0)
  await verifyTypingLayout(page, app, push)
  assert.deepEqual(errors, [])
  console.log('PASS: bundled Cowork iframe, avatar-free headers, sender mentions, folding, nickname previews, IME, ACK ordering, retries, room drafts, stickers, multi-image and video sends')
  console.log('PASS: dual media, same-time WS refresh, card covers and albums, slide changes, delayed clipboard/save, video swap, seek, audio state and cancellation')
  console.log('PASS: lightbox menu, outside click, Escape and focus, sticker availability, PNG clipboard, GIF conversion and original download, Ctrl+C / Cmd+C, text selection, denied clipboard and narrow layout')
} finally {
  await browser.close()
}
