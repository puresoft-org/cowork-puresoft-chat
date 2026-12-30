import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { copyImage, saveImage } from '../vendor/chat-core/chat-image-actions.ts'
import { isImageCopyShortcut } from '../vendor/chat-core/chat-lightbox.ts'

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
