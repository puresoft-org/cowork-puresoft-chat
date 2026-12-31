import type { MediaVariant, Sticker } from './sdk/types.ts'
import { bindLightbox } from './chat-lightbox.ts'
import { imageDataPrefix, originalImage } from './chat-image-actions.ts'
import { attachmentName } from './chat-media-mode.ts'
import { loadPreferred, type MediaSource } from './chat-media-sources.ts'
import { forgetVideos, videoAttachment, videoPreview } from './chat-video.ts'
import { mediaRequest } from './chat-upload.ts'
import { isVideo, pasteImages, type AddImages, type Attachment } from './chat-attachments.ts'
import { action, element, get, icon, toast } from './chat-view.ts'

const { plugin } = window.orca
const preview = get<HTMLDialogElement>('#preview')
const full = get<HTMLImageElement>('#preview img')
type Loaded = { value: HTMLImageElement; variant: MediaVariant }
export type MediaItem = { media: MediaSource; save?: () => Promise<void>; loaded?: Loaded }
const images = new WeakMap<HTMLButtonElement, MediaItem>()

async function imageData(mediaId: string, variant: MediaVariant, current: () => boolean) {
  let uri = ''
  for (;;) {
    if (!current()) throw new Error('图片已关闭')
    const { data, total } = await mediaRequest(() =>
      plugin.request('chat.getImageData', { mediaId, variant, offset: uri.length }, { timeoutMs: 120000 }))
    if (!data || total > 36 * 1024 * 1024) throw new Error()
    uri += data
    if (uri.length >= total) break
  }
  if (!imageDataPrefix.test(uri) || !current()) throw new Error()
  return uri
}

function loadImage(media: MediaSource, current: () => boolean) {
  return loadPreferred(media, async variant => {
    const image = element('img')
    image.alt = '聊天图片'
    image.src = await imageData(media.id, variant, current)
    await image.decode()
    return image
  })
}

// Closing and reopening can precede delivery of the old dialog's close event.
let clearPreview: (() => void) | undefined
preview.onclose = () => { if (!preview.open) clearPreview?.() }

function showPreview(group: MediaItem[], item: MediaItem, loaded: Loaded) {
  clearPreview?.()
  const { media, save } = item
  const index = group.indexOf(item)
  const name = attachmentName(media)
  const current = () => preview.open && clearPreview === cleanup
  let navigation = 0
  async function move(step: number) {
    const next = group[index + step]
    if (!next) return
    const ticket = ++navigation
    const active = () => current() && ticket === navigation
    try {
      const image = next.loaded ?? await loadImage(next.media, active)
      if (active()) showPreview(group, next, image)
    } catch { if (active()) toast('无法载入图片') }
  }
  function menuItem(label: string, glyph: string, run: () => Promise<void>) {
    const button = action(label, run, '')
    button.setAttribute('role', 'menuitem')
    button.tabIndex = -1
    button.prepend(icon(glyph))
    return button
  }
  const copy = menuItem('复制图片', 'copy', async () => {
    toast('复制中…')
    let result = '已复制'
    try {
      await original.copy()
    } catch (error) {
      result = error instanceof DOMException && error.name === 'NotAllowedError'
        ? '无法复制图片，请检查剪贴板权限或选择「保存原文件」'
        : '当前图片无法复制，请尝试「保存原文件」'
    }
    if (current()) toast(result)
  })
  const shortcut = element('kbd', '', /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? '⌘C' : 'Ctrl+C')
  shortcut.setAttribute('aria-hidden', 'true')
  copy.append(shortcut)
  copy.setAttribute('aria-keyshortcuts', 'Meta+C Control+C')
  const download = menuItem('保存原文件', 'download', async () => {
    try { await original.save(name) }
    catch { if (current()) toast('无法保存图片，请检查下载权限') }
  })
  const menu = get('#lightbox-menu')
  menu.replaceChildren(copy, download)
  if (save) menu.append(menuItem('存为表情包', 'saveSticker', save))
  const previous = action('上一张', () => move(-1), 'lightbox-step previous', 'chevron')
  const next = action('下一张', () => move(1), 'lightbox-step next', 'chevron')
  if (index > 0) preview.append(previous)
  if (index + 1 < group.length) preview.append(next)
  get('#preview .lightbox-page').textContent = group.length > 1 ? `${index + 1} / ${group.length}` : ''
  full.src = loaded.value.src
  if (!preview.open) preview.showModal()
  const unbind = bindLightbox(preview, () => copy.click(), group.length > 1 ? move : undefined)
  function cleanup() {
    clearPreview = undefined
    unbind()
    menu.replaceChildren()
    previous.remove()
    next.remove()
    const notice = preview.querySelector<HTMLElement>('#notice')
    if (notice) notice.hidden = true
    if (!preview.open) full.removeAttribute('src')
  }
  clearPreview = cleanup
  const original = originalImage(full, loaded.variant === 'preview'
    ? () => imageData(media.id, 'original', current) : undefined, current)
}

// Decode images only when they approach the viewport. Limit concurrent transfers
// so a long scrollback cannot queue dozens of multi-megabyte RPCs at once.
const queue: HTMLButtonElement[] = []
let running = 0
function drain() {
  while (running < 2 && queue.length) {
    const button = queue.shift()!
    if (!button.isConnected) continue
    running++
    const photo = button.classList.contains('photo')
    const click = button.onclick
    button.disabled = true
    if (!button.firstElementChild) button.textContent = photo ? '载入图片…' : '…'
    const item = images.get(button)!
    void loadImage(item.media, () => button.isConnected).then(loaded => {
      if (!button.isConnected) return
      if (photo) item.loaded = loaded
      button.replaceChildren(loaded.value)
    }).catch(() => {
      button.textContent = photo ? '重新加载图片' : '重试'
      button.onclick = () => { button.onclick = click; queue.push(button); drain() }
    }).finally(() => { button.disabled = false; running--; drain() })
  }
}

const enqueue: IntersectionObserverCallback = (entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    observer.unobserve(entry.target)
    queue.push(entry.target as HTMLButtonElement)
  }
  drain()
}
const observer = new IntersectionObserver(enqueue, { root: get('#history'), rootMargin: '160px' })
// A full collection can hold 300 animated originals. Release offscreen data
// URLs and skip queued transfers when scrolling quickly through the grid.
const stickers = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const tile = entry.target as HTMLButtonElement
    if (entry.isIntersecting) {
      if (!tile.hasChildNodes()) queue.push(tile)
    } else {
      const pending = queue.indexOf(tile)
      if (pending !== -1) queue.splice(pending, 1)
      if (tile.firstElementChild) {
        tile.replaceChildren()
        tile.disabled = true
      }
    }
  }
  drain()
}, { root: get('#stickerGrid'), rootMargin: '72px' })

export function observeSticker(button: HTMLButtonElement, sticker: Sticker) {
  button.dataset.id = sticker.media_id
  images.set(button, { media: sticker.media ?? { id: sticker.media_id, kind: 'sticker' } })
  stickers.observe(button)
}

export function forgetImages(node: HTMLElement) {
  forgetVideos(node)
  node.querySelectorAll('.photo').forEach(item => observer.unobserve(item))
  node.querySelectorAll('.stickerTile').forEach(item => stickers.unobserve(item))
}

export function attachment(item: MediaItem, inline: boolean, group: MediaItem[], preview?: string) {
  const { media } = item
  if (media.kind === 'video') return videoAttachment(media, inline)
  const name = attachmentName(media)
  if (!inline) {
    const button = action('', async () => {
      const active = () => button.isConnected && !button.closest('[hidden]') && !document.querySelector('dialog[open]')
      const image = await loadImage(media, active)
      if (active()) showPreview(group, item, image)
    }, 'fileTile')
    button.title = '查看大图 · ' + name
    button.setAttribute('aria-label', button.title)
    button.append(icon('image'), element('span', '', name))
    return button
  }
  const button = element('button', 'photo', '图片')
  if (preview?.startsWith('data:image/')) {
    const thumb = element('img')
    thumb.src = preview
    thumb.alt = '聊天图片'
    button.replaceChildren(thumb)
  }
  button.dataset.id = media.id
  images.set(button, item)
  button.title = '查看大图 · ' + name
  button.disabled = true
  button.onclick = () => showPreview(group, item, item.loaded!)
  if (media.width && media.height) button.style.aspectRatio = String(Math.max(.75, Math.min(media.width / media.height, 3)))
  observer.observe(button)
  return button
}

export function discardAttachments(items: Attachment[]) {
  for (const item of items) {
    if (item.preview.startsWith('blob:')) URL.revokeObjectURL(item.preview)
  }
  const ids = items.flatMap(item => 'clipboardId' in item ? [item.clipboardId] : [])
  if (ids.length) void plugin.request('chat.discardClipboardImages', { ids }).catch(() => {})
}

export function localPreview(item: Pick<Attachment, 'preview'>, video = false) {
  const tile = element('div', 'attachment')
  if (video) {
    const clip = element('video')
    clip.muted = true
    clip.preload = 'metadata'
    clip.src = item.preview
    clip.setAttribute('aria-label', '待发送视频')
    tile.append(clip, icon('play'))
  } else if (item.preview) {
    const thumb = element('img')
    thumb.src = item.preview
    thumb.alt = '待发送图片'
    thumb.onerror = () => thumb.replaceWith(icon('image'))
    tile.append(thumb)
  } else tile.append(icon('image'))
  return tile
}

export function showAttachments(items: Attachment[], remove: (index: number) => void) {
  const strip = get('#attachments')
  strip.hidden = !items.length
  strip.replaceChildren(...items.map((item, index) => {
    const tile = localPreview(item, isVideo(item))
    if ('file' in item) tile.title = item.file.name
    tile.append(action('移除附件 ' + (index + 1), () => remove(index), '', 'close'))
    return tile
  }))
}

export function bindImages(active: () => boolean, add: AddImages) {
  const picker = get<HTMLInputElement>('#picker')
  const room = get('#room')
  const drop = get('#drop')
  get('#picture').onclick = () => picker.click()
  picker.onchange = () => { add(Array.from(picker.files ?? []), false); picker.value = '' }
  document.addEventListener('paste', event => {
    if (!active() || document.querySelector('dialog[open]') || !(room.contains(event.target as Node) ||
        event.target === document.body || event.target === document.documentElement)) return
    pasteImages(event, add)
  })
  room.ondragover = event => {
    if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); drop.hidden = false }
  }
  room.ondragleave = event => { if (!room.contains(event.relatedTarget as Node | null)) drop.hidden = true }
  room.ondrop = event => {
    event.preventDefault()
    drop.hidden = true
    add(Array.from(event.dataTransfer?.files ?? []), false)
  }
  return () => { drop.hidden = true; preview.close(); videoPreview.close() }
}
