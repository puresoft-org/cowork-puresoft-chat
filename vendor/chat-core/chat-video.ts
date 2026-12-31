import type { MediaVariant } from './sdk/types.ts'
import { base64Bytes, downloadName } from './chat-image-actions.ts'
import { attachmentName } from './chat-media-mode.ts'
import { loadPreferred, type MediaSource } from './chat-media-sources.ts'
import { videoLimit, videoTypes } from './chat-protocol.ts'
import { mediaRequest, messageId } from './chat-upload.ts'
import { action, element, get, icon, openExternal, toast } from './chat-view.ts'

const { plugin } = window.orca
export const videoPreview = get<HTMLDialogElement>('#videoPreview')
type Clip = { value: Blob; variant: MediaVariant }

async function videoData(media: MediaSource, variant: MediaVariant, signal: AbortSignal) {
  const transferId = messageId()
  const release = () => { void plugin.request('chat.releaseVideo', { transferId }).catch(() => {}) }
  signal.addEventListener('abort', release, { once: true })
  try {
    const chunks: Blob[] = []
    let offset = 0
    for (;;) {
      const { data, total } = await mediaRequest(() => plugin.request('chat.getVideoData',
        { mediaId: media.id, offset, transferId, variant }, { timeoutMs: 120000 }), signal)
      if (!data || total > videoLimit) throw new Error()
      const bytes = base64Bytes(data)
      chunks.push(new Blob([bytes]))
      offset += bytes.length
      if (offset >= total) break
    }
    const mime = (variant === 'preview' ? media.compressed_mime_type : media.mime_type) ?? ''
    return new Blob(chunks, { type: videoTypes.includes(mime) ? mime : 'video/mp4' })
  } catch (error) {
    if (!signal.aborted) release()
    throw error
  } finally {
    signal.removeEventListener('abort', release)
  }
}

function discard(video: HTMLVideoElement) {
  video.onerror = video.oncanplay = video.onseeked = null
  video.pause()
  const url = video.getAttribute('src')
  video.removeAttribute('src')
  video.load()
  if (url) URL.revokeObjectURL(url)
}

// Seek offscreen. Recheck the visible player's position and controls when the
// seek finishes, since the user may have paused, scrubbed or changed volume.
export function switchVideo(visible: HTMLVideoElement, original: HTMLVideoElement, current: () => boolean,
  commit: () => void) {
  function ready() {
    if (!current() || original.seeking || original.readyState < 3) return
    const position = Math.min(visible.currentTime, original.duration)
    if (Math.abs(original.currentTime - position) > (visible.paused ? .001 : .1)) {
      original.currentTime = position
      return
    }
    original.onseeked = original.oncanplay = null
    original.volume = visible.volume
    original.muted = visible.muted
    original.playbackRate = visible.playbackRate
    const playing = !!visible.error || (!visible.paused && !visible.ended)
    visible.pause()
    commit()
    if (playing) void original.play().catch(() => {})
  }
  original.oncanplay = original.onseeked = ready
  ready()
}

let closeVideo: (() => void) | undefined
videoPreview.onclose = () => { if (!videoPreview.open) closeVideo?.() }

async function playVideo(media: MediaSource, cached?: Clip) {
  closeVideo?.()
  let video = get<HTMLVideoElement>('#videoPreview video')
  const external = get<HTMLButtonElement>('#videoPreview .external')
  const save = get<HTMLButtonElement>('#videoPreview .saveVideo')
  const status = get('#videoPreview [role=status]')
  const controller = new AbortController()
  const { signal } = controller
  const current = () => !signal.aborted && videoPreview.open
  let staging: HTMLVideoElement | undefined
  let originalBytes: Promise<Blob> | undefined
  function downloadOriginal() {
    return originalBytes ??= videoData(media, 'original', signal).catch(error => {
      originalBytes = undefined
      throw error
    })
  }
  get('#videoPreview strong').textContent = attachmentName(media)
  get('#videoPreview button[title]').onclick = () => videoPreview.close()
  external.hidden = !window.orca.shell
  external.disabled = true
  save.disabled = true
  save.onclick = async () => {
    save.disabled = true
    try {
      const bytes = await downloadOriginal()
      if (!current()) return
      const link = element('a')
      const extension = bytes.type === 'video/webm' ? 'webm' : bytes.type === 'video/quicktime' ? 'mov' : 'mp4'
      link.download = downloadName(attachmentName(media), extension, 'video')
      link.href = URL.createObjectURL(bytes)
      try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(link.href), 0) }
    } catch { if (current()) toast('无法保存原视频，请重试') }
    finally { if (current()) save.disabled = false }
  }
  function failed() {
    if (!current()) return
    video.hidden = true
    status.textContent = '无法预览此视频，请重试或在外部打开'
  }
  status.textContent = '正在载入视频…'
  videoPreview.showModal()
  closeVideo = () => {
    closeVideo = undefined
    controller.abort()
    save.onclick = external.onclick = null
    video.hidden = true
    discard(video)
    if (staging) discard(staging)
  }

  if (window.orca.shell) void plugin.request('chat.getVideoUrl', { mediaId: media.id }).then(link => {
    if (!current()) return
    external.disabled = false
    external.onclick = () => openExternal(link).catch(() => toast('视频链接打开失败'))
  }).catch(() => {})

  try {
    const clip = cached ?? await loadPreferred(media, variant => videoData(media, variant, signal), signal)
    if (!current()) return
    status.textContent = ''
    video.hidden = false
    video.onerror = failed
    video.src = URL.createObjectURL(clip.value)
    void video.play().catch(() => {})
    save.disabled = false
    if (clip.variant === 'original') {
      originalBytes = Promise.resolve(clip.value)
      return
    }
    const bytes = await downloadOriginal().catch(() => undefined)
    if (!bytes || !current()) return
    const original = staging = element('video')
    original.controls = original.playsInline = true
    original.setAttribute('controlslist', 'nodownload')
    original.preload = 'auto'
    original.onerror = () => { discard(original); staging = undefined }
    original.src = URL.createObjectURL(bytes)
    switchVideo(video, original, current, () => {
      video.replaceWith(original)
      discard(video)
      video = original
      staging = undefined
      status.textContent = ''
      original.onerror = failed
    })
  } catch { failed() }
}

// Load at most one inline clip at a time. The dialog can reuse its Blob but
// owns separate object URLs so removing a message never interrupts playback.
type Tile = { media: MediaSource; video: HTMLVideoElement; controller?: AbortController; clip?: Clip }
const tiles = new WeakMap<Element, Tile>()
const queue = new Set<Element>()
let running = false

async function drain() {
  if (running) return
  running = true
  for (const button of queue) {
    queue.delete(button)
    const tile = tiles.get(button)
    if (!tile || !button.isConnected) continue
    const { signal } = tile.controller = new AbortController()
    try {
      const clip = await loadPreferred(tile.media, variant => videoData(tile.media, variant, signal), signal)
      if (signal.aborted) continue
      tile.clip = clip
      tile.video.src = URL.createObjectURL(clip.value)
    } catch { /* Keep the play button for a manual retry. */ }
  }
  running = false
}

function unload(button: Element) {
  queue.delete(button)
  const tile = tiles.get(button)
  if (!tile) return
  tile.controller?.abort()
  tile.clip = undefined
  discard(tile.video)
}

const observer = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) queue.add(target)
    else unload(target)
  }
  void drain()
}, { root: get('#history') })

export function forgetVideos(node: HTMLElement) {
  node.querySelectorAll('.inlineVideo').forEach(button => {
    observer.unobserve(button)
    unload(button)
    tiles.delete(button)
  })
}

export function videoAttachment(media: MediaSource, inline: boolean) {
  const name = attachmentName(media)
  const button = action('', () => {
    void playVideo(media, tiles.get(button)?.clip).catch(() => toast('无法播放视频'))
  }, inline ? 'inlineVideo' : 'fileTile')
  button.dataset.id = media.id
  button.title = '播放视频 · ' + name
  button.setAttribute('aria-label', button.title)
  if (inline) {
    const video = element('video')
    video.muted = video.playsInline = true
    tiles.set(button, { media, video })
    button.append(video, icon('play'))
    observer.observe(button)
  } else button.append(icon('play'), element('span', '', name))
  return button
}
