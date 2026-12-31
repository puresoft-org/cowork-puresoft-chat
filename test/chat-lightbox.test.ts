import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { copyImage, originalImage, saveImage } from '../vendor/chat-core/chat-image-actions.ts'
import { bindLightbox, isImageCopyShortcut } from '../vendor/chat-core/chat-lightbox.ts'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGNoWL0MD2IYlcaGAPMNtaW1v1hDAAAAAElFTkSuQmCC'
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

function image(src: string, naturalWidth = 10, naturalHeight = 10) {
  return { src, width: 5, height: 5, naturalWidth, naturalHeight } as HTMLImageElement
}

function replaceGlobal(t: TestContext, name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  })
}

function clipboard(t: TestContext) {
  const writes: Promise<Blob>[] = []
  class Item {
    constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
  }
  replaceGlobal(t, 'ClipboardItem', Item)
  replaceGlobal(t, 'navigator', { clipboard: {
    async write(items: Item[]) {
      assert.equal(items.length, 1)
      assert.ok(items[0] instanceof Item)
      assert.deepEqual(Object.keys(items[0].data), ['image/png'])
      const result = Promise.resolve(items[0].data['image/png'])
      writes.push(result)
      await result
    },
  } })
  return writes
}

// Exercise the same dialog and document listeners as the panel, including cleanup between slides.
function lightbox(t: TestContext, copy = () => {}) {
  const doc = Object.assign(new EventTarget(), { activeElement: null as EventTarget | null, getSelection: () => '' })
  replaceGlobal(t, 'document', doc)
  replaceGlobal(t, 'ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  class Button extends EventTarget {
    disabled = false
    attributes = new Map<string, string>()
    focus() { doc.activeElement = this }
    contains(target: EventTarget) { return target === this }
    setAttribute(key: string, value: string) { this.attributes.set(key, value) }
  }
  const more = new Button()
  const items = [new Button(), new Button(), new Button()]
  const menu = Object.assign(new EventTarget(), {
    hidden: true, contains: (target: EventTarget) => items.some(item => item === target),
    querySelectorAll: () => items.filter(item => !item.disabled),
  })
  const photo = Object.assign(new EventTarget(), { style: {}, classList: { toggle() {} } })
  const frame = { querySelector: () => photo }
  const dialog = Object.assign(new EventTarget(), {
    open: true, close() { this.open = false },
    querySelector(selector: string) {
      if (selector === '.lightbox-frame') return frame
      if (selector === '#lightbox-more') return more
      if (selector === '#lightbox-menu') return menu
      return new Button()
    },
  })
  const unbind = bindLightbox(dialog as unknown as HTMLDialogElement, copy)
  t.after(unbind)
  function press(key: string, options: KeyboardEventInit = {}) {
    return !doc.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }),
      { key, ctrlKey: false, metaKey: false, ...options }))
  }
  return { doc, dialog, items, more, menu, press, unbind, toggle: () => more.dispatchEvent(new Event('click')) }
}

test('more menu toggles, wraps focus past busy actions and dismisses on outside pointer or unbind', t => {
  const { doc, dialog, items, more, menu, press, toggle, unbind } = lightbox(t)
  items[1].disabled = true
  toggle()
  assert.equal(menu.hidden, false)
  assert.equal(more.attributes.get('aria-expanded'), 'true')
  assert.equal(doc.activeElement, items[0])
  assert.ok(press('ArrowUp'))
  assert.equal(doc.activeElement, items[2])
  assert.ok(press('ArrowDown'))
  assert.equal(doc.activeElement, items[0])
  assert.ok(press('ArrowDown'))
  assert.equal(doc.activeElement, items[2])
  toggle()
  assert.equal(menu.hidden, true)
  toggle()
  dialog.dispatchEvent(new Event('pointerdown'))
  assert.ok(menu.hidden && dialog.open)
  assert.equal(more.attributes.get('aria-expanded'), 'false')
  toggle()
  unbind()
  toggle()
  assert.ok(menu.hidden)
  assert.equal(press('Escape'), false)
})

test('Escape and native cancel dismiss the menu first and a second Escape closes the lightbox', t => {
  const { doc, dialog, menu, more, press, toggle } = lightbox(t)
  toggle()
  assert.equal(dialog.dispatchEvent(new Event('cancel', { cancelable: true })), false)
  assert.ok(menu.hidden && dialog.open)
  toggle()
  assert.equal(press('Escape', { isComposing: true }), false)
  assert.ok(!menu.hidden)
  assert.ok(press('Escape'))
  assert.ok(menu.hidden && dialog.open)
  assert.equal(doc.activeElement, more)
  assert.ok(press('Escape', { repeat: true }))
  assert.ok(dialog.open)
  assert.ok(press('Escape'))
  assert.equal(dialog.open, false)
})

test('Ctrl+C and Cmd+C trigger a single copy with the menu closed or open and stop after close', t => {
  let copies = 0
  const { dialog, press, toggle } = lightbox(t, () => { copies++ })
  assert.ok(press('c', { ctrlKey: true }))
  assert.ok(press('c', { ctrlKey: true, repeat: true }))
  assert.equal(copies, 1)
  toggle()
  assert.ok(press('C', { metaKey: true }))
  dialog.close()
  assert.equal(press('c', { metaKey: true }), false)
  assert.equal(copies, 2)
})

test('lightbox copies the original PNG bytes without a canvas or another request', async t => {
  const writes = clipboard(t)
  await copyImage(image(png))
  assert.equal(writes.length, 1)
  const blob = await writes[0]
  assert.equal(blob.type, 'image/png')
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), Buffer.from(png.split(',')[1], 'base64'))
})

test('non-PNG copy begins in the user gesture and encodes at intrinsic resolution', async t => {
  const writes = clipboard(t)
  const source = image(gif, 640, 320)
  const encoded = new Blob(['encoded'], { type: 'image/png' })
  let finish!: BlobCallback
  const canvas = {
    width: 0, height: 0,
    getContext(type: string) {
      assert.equal(type, '2d')
      return { drawImage: (...args: unknown[]) => assert.deepEqual(args, [source, 0, 0]) }
    },
    toBlob(callback: BlobCallback, type: string) {
      assert.equal(type, 'image/png')
      finish = callback
    },
  }
  replaceGlobal(t, 'document', { createElement(tag: string) { assert.equal(tag, 'canvas'); return canvas } })
  const copying = copyImage(source)
  assert.equal(writes.length, 1)
  assert.deepEqual([canvas.width, canvas.height], [640, 320])
  finish(encoded)
  await copying
  assert.equal(await writes[0], encoded)
  const failed = copyImage(source)
  finish(null)
  await assert.rejects(failed, /转换/)
})

test('copy rejects unavailable images, unsupported environments and clipboard denial', async t => {
  const writes = clipboard(t)
  await assert.rejects(copyImage(image(png, 0)), /载入/)
  await assert.rejects(copyImage(image(gif, 10_000, 10_000)), /尺寸/)
  await assert.rejects(copyImage(image('data:text/plain;base64,QQ==')), /格式/)
  assert.equal(writes.length, 0)
  navigator.clipboard.write = async () => { throw new DOMException('denied', 'NotAllowedError') }
  await assert.rejects(copyImage(image(png)), { name: 'NotAllowedError' })
  Reflect.deleteProperty(globalThis, 'ClipboardItem')
  await assert.rejects(copyImage(image(png)), /不支持/)
})

test('copy shortcuts respect text selection, modifier keys, composition and handled events', () => {
  const ctrl = { key: 'c', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, defaultPrevented: false }
  assert.ok(isImageCopyShortcut(ctrl, ''))
  assert.ok(isImageCopyShortcut({ ...ctrl, key: 'C', ctrlKey: false, metaKey: true }, ''))
  assert.equal(isImageCopyShortcut(ctrl, '选中文字'), false)
  for (const patch of [
    { key: 'v' }, { ctrlKey: false }, { metaKey: true }, { altKey: true },
    { shiftKey: true }, { isComposing: true }, { defaultPrevented: true },
  ]) assert.equal(isImageCopyShortcut({ ...ctrl, ...patch }, ''), false)
})

test('save keeps the original data and derives a safe extension from the image', t => {
  const downloads: string[][] = []
  replaceGlobal(t, 'document', { createElement(tag: string) {
    assert.equal(tag, 'a')
    return { href: '', download: '', click() { downloads.push([this.href, this.download]) } }
  } })
  saveImage(gif, '表情.gif')
  saveImage(png, '../album\\shot?.exe')
  saveImage(png, '')
  assert.throws(() => saveImage('data:text/html;base64,QQ==', 'a.html'))
  assert.deepEqual(downloads, [[gif, '表情.gif'], [png, 'shot_.png'], [png, 'image.png']])
})

test('copy and save wait for the original even before the lightbox has upgraded', async t => {
  const writes = clipboard(t)
  const downloads: string[] = []
  let finish!: (src: string) => void
  let decode!: () => void
  replaceGlobal(t, 'document', { createElement(tag: string) {
    if (tag === 'a') return { download: '', href: '', click() { downloads.push(this.href) } }
    return { ...image(''), decode: () => new Promise<void>(resolve => { decode = resolve }) }
  } })
  const shown = image(gif)
  let count = 0
  const actions = originalImage(shown, () => {
    count++
    return new Promise(resolve => { finish = resolve })
  }, () => true)
  const copying = actions.copy()
  assert.equal(writes.length, 1)
  const saving = actions.save('photo.png')
  assert.deepEqual(downloads, [])
  finish(png)
  await saving
  assert.deepEqual(downloads, [png])
  assert.equal(shown.src, gif)
  decode()
  await copying
  assert.deepEqual(Buffer.from(await (await writes[0]).arrayBuffer()), Buffer.from(png.split(',')[1], 'base64'))
  assert.equal(shown.src, png)
  assert.equal(count, 1)
})

test('failed original requests never copy or download the preview and allow retry', async t => {
  const writes = clipboard(t)
  const downloads: string[] = []
  replaceGlobal(t, 'document', { createElement(tag: string) {
    if (tag === 'a') return { download: '', href: '', click() { downloads.push(this.href) } }
    return { ...image(''), async decode() {} }
  } })
  let requests = 0
  const shown = image(gif)
  const actions = originalImage(shown, async () => {
    if (++requests === 1) throw new Error('offline')
    return png
  }, () => true)
  await Promise.all([assert.rejects(actions.copy(), /offline/), assert.rejects(actions.save('shot'), /offline/)])
  await assert.rejects(writes[0], /offline/)
  assert.equal(shown.src, gif)
  assert.deepEqual(downloads, [])
  await Promise.all([actions.copy(), actions.save('shot')])
  assert.deepEqual(Buffer.from(await (await writes[1]).arrayBuffer()), Buffer.from(png.split(',')[1], 'base64'))
  assert.deepEqual(downloads, [png])
  assert.equal(requests, 2)
})

test('a late decode cannot replace a new slide or a closed lightbox, and decode errors preserve the preview', async t => {
  let finish!: () => void
  let fail!: () => void
  replaceGlobal(t, 'document', { createElement: () => ({
    ...image(''), decode: () => new Promise<void>((resolve, reject) => { finish = resolve; fail = reject }),
  }) })
  const shown = image(gif)
  let current = true
  originalImage(shown, async () => png, () => current)
  await setImmediate()
  current = false
  shown.src = 'another slide'
  finish()
  await setImmediate()
  assert.equal(shown.src, 'another slide')
  shown.src = gif
  originalImage(shown, async () => png, () => true)
  await setImmediate()
  fail()
  await setImmediate()
  assert.equal(shown.src, gif)
})
