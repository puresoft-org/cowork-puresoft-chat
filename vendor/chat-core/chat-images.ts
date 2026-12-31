import { createHash, randomUUID } from 'node:crypto'
import {
  attachmentLimit, checkSticker, imageChunk, imageDownloadChunk, imageFilename, imageMime, imageTypes,
  stickerLimit, stickerTypes, uploadLimit, videoLimit, videoMime, videoTypes,
  type ClipboardImage, type ImagePart, type ImageUpload,
} from './chat-protocol.ts'
import { readClipboardImages, type ClipboardSource } from './chat-clipboard.ts'
import type { ExtendCard, MediaVariant } from './sdk/types.ts'
import type { PuresoftUserClient } from './sdk/user.ts'

const maxImage = 25 * 1024 * 1024
// Leave space for two concurrent full-size downloads after base64 encoding.
const cacheBudget = 72 * 1024 * 1024

function mediaKey(id: string, variant: MediaVariant) {
  if (variant !== 'preview' && variant !== 'original') throw new Error('无效媒体版本')
  return variant + ':' + id
}

type Kind = 'image' | 'sticker' | 'video'
type Upload = Pick<ImagePart, 'convId' | 'filename' | 'mimeType'> & {
  kind: Kind
  chunks: Buffer[]
  size: number
  expiry?: NodeJS.Timeout
}

/** All cached data and unfinished uploads are scoped to a single login. */
export class ChatImages {
  private readonly uploads = new Map<string, Upload>()
  private readonly clipboard = new Map<string, ClipboardSource>()
  private readonly cache = new Map<string, string>()
  private readonly pending = new Map<string, Promise<string>>()
  private readonly covers = new Map<string, { original: string; preview?: string | null }>()
  private size = 0
  private readonly videos = new Map<string, {
    key: string; bytes: Promise<Uint8Array>; controller: AbortController; expiry: NodeJS.Timeout
  }>()

  constructor(
    private readonly client: PuresoftUserClient,
    private readonly signal: AbortSignal,
    private readonly readImages = readClipboardImages,
  ) {
    signal.addEventListener('abort', () => {
      for (const id of this.videos.keys()) this.releaseVideo(id)
      for (const id of this.uploads.keys()) this.discardUpload(id)
    }, { once: true })
  }

  async readClipboard(limit: number) {
    const images = await this.readImages(limit, this.signal)
    this.signal.throwIfAborted()
    const result: ClipboardImage[] = []
    let total = 0
    for (const image of [...this.clipboard.values(), ...images]) total += image.bytes.length
    if (total > attachmentLimit * uploadLimit || this.clipboard.size + images.length > 64) {
      throw new Error('请先发送或移除待发图片')
    }
    for (const image of images) {
      const clipboardId = randomUUID()
      this.clipboard.set(clipboardId, image)
      result.push({ clipboardId, preview: image.preview })
    }
    return result
  }

  discard(ids: string[]) {
    for (const id of ids) this.clipboard.delete(id)
    return null
  }

  private async sendMedia(bytes: Buffer, filename: string, mime: string, kind: Kind) {
    this.signal.throwIfAborted()
    if (kind === 'sticker') checkSticker(mime, bytes.length)
    const media = await this.client.uploadMedia({
      kind, mime_type: mime, filename: imageFilename(filename, mime),
    }, bytes)
    this.signal.throwIfAborted()
    return media.id
  }

  async uploadSticker(input: ImageUpload) {
    const id = await this.uploadAttachment(input, 'sticker')
    if (!id) return null
    this.signal.throwIfAborted()
    return (await this.client.saveSticker(id)).sticker
  }

  async uploadAttachment(input: ImageUpload, kind?: 'image' | 'sticker') {
    if (!('clipboardId' in input)) {
      return this.upload(input, kind ?? (videoTypes.includes(input.mimeType) ? 'video' : 'image'))
    }
    const image = this.clipboard.get(input.clipboardId)
    if (!image) throw new Error('请重新粘贴图片')
    const { bytes, filename } = image
    const mime_type = imageMime(bytes)
    if (!mime_type) throw new Error('图片格式不支持')
    return this.sendMedia(bytes, filename, mime_type, kind ?? 'image')
  }

  discardUpload(id: string) {
    clearTimeout(this.uploads.get(id)?.expiry)
    this.uploads.delete(id)
    return null
  }

  private async upload({ uploadId, convId, offset, data, final, mimeType, filename }: ImagePart, kind: Kind) {
    const allowed = kind === 'sticker' ? stickerTypes : kind === 'video' ? videoTypes : imageTypes
    if (!allowed.includes(mimeType) || !uploadId || uploadId.length > 64 || typeof filename !== 'string' ||
        !Number.isSafeInteger(offset) || offset < 0 || typeof final !== 'boolean' ||
        !data || data.length > imageChunk || data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) {
      throw new Error(kind === 'video' ? '无效视频' : '无效图片')
    }
    if (!offset && !this.uploads.has(uploadId) && this.uploads.size < 2) {
      this.uploads.set(uploadId, { kind, convId, mimeType, filename, chunks: [], size: 0 })
    }
    const upload = this.uploads.get(uploadId)
    if (!upload || upload.kind !== kind || upload.convId !== convId || upload.mimeType !== mimeType ||
        upload.filename !== filename || offset !== upload.size) throw new Error('请重新发送附件')
    const bytes = Buffer.from(data, 'base64')
    upload.size += bytes.length
    if (upload.size > (kind === 'sticker' ? stickerLimit : kind === 'video' ? videoLimit : uploadLimit)) {
      this.discardUpload(uploadId)
      if (kind === 'video') throw new Error('视频超过 200 MiB')
      throw new Error(kind === 'sticker' ? '表情包不能超过 5 MiB' : '图片超过 15 MiB')
    }
    upload.chunks.push(bytes)
    clearTimeout(upload.expiry)
    if (!final) {
      upload.expiry = setTimeout(() => this.discardUpload(uploadId), 90_000).unref()
      return null
    }
    this.uploads.delete(uploadId)
    const media = Buffer.concat(upload.chunks, upload.size)
    upload.chunks.length = 0
    if (kind === 'video') {
      if (videoMime(media) !== mimeType) throw new Error('视频类型不匹配')
    } else if (imageMime(media) !== mimeType) throw new Error('图片类型不匹配')
    return this.sendMedia(media, filename, mimeType, kind)
  }

  // Some cards have signed links only. Bind them to a local ID when returning
  // the card so the panel can never ask the worker to fetch an arbitrary URL.
  bindCover(card: ExtendCard) {
    if (card.cover_media_id || !card.cover_url || card.media?.some(m => m.url === card.cover_url)) return card
    const id = 'cover:' + createHash('sha256').update(card.cover_url).digest('hex')
    this.covers.delete(id)
    if (this.covers.size >= 512) this.covers.delete(this.covers.keys().next().value!)
    this.covers.set(id, { original: card.cover_url, preview: card.cover_preview_url })
    return { ...card, cover_media_id: id }
  }

  private async download(id: string, variant: MediaVariant, key: string) {
    const cover = this.covers.get(id)
    const coverLink = cover?.[variant]
    if (cover && !coverLink) throw new Error('无效封面地址')
    const bytes = Buffer.from(coverLink ? await this.client.downloadCover(coverLink, maxImage)
      : await this.client.downloadMedia(id, maxImage, variant))
    const mime = imageMime(bytes)
    if (!mime) throw new Error('图片格式不支持')
    const url = 'data:' + mime + ';base64,' + bytes.toString('base64')
    while (this.cache.size >= 64 || this.size + url.length > cacheBudget) {
      const oldest = this.cache.keys().next().value!
      this.size -= this.cache.get(oldest)!.length
      this.cache.delete(oldest)
    }
    this.cache.set(key, url)
    this.size += url.length
    return url
  }

  releaseVideo(transferId: string) {
    const transfer = this.videos.get(transferId)
    if (transfer) {
      clearTimeout(transfer.expiry)
      this.videos.delete(transferId)
      transfer.controller.abort()
    }
    return null
  }

  // Inline and full-screen players may be reading different variants concurrently.
  // Each reader owns its cursor and cancellation, even across shared workspaces.
  async videoPart(id: string, offset: number, variant: MediaVariant = 'original', transferId = 'legacy:' + variant) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('无效视频偏移量')
    if (!transferId || typeof transferId !== 'string' || transferId.length > 64) throw new Error('无效视频请求')
    this.signal.throwIfAborted()
    const key = mediaKey(id, variant)
    if (!offset) {
      this.releaseVideo(transferId)
      if (this.videos.size >= 3) throw new Error('正在下载另一个视频')
      const controller = new AbortController()
      this.videos.set(transferId, {
        key, controller, bytes: this.client.downloadMedia(id, videoLimit, variant, controller.signal),
        expiry: setTimeout(() => this.releaseVideo(transferId), 120_000).unref(),
      })
    }
    const current = this.videos.get(transferId)
    if (!current || current.key !== key) throw new Error('请重新打开视频')
    try {
      const bytes = await current.bytes
      current.controller.signal.throwIfAborted()
      if (offset >= bytes.length) throw new Error('视频读取失败')
      const end = Math.min(offset + 512 * 1024, bytes.length)
      const data = Buffer.from(bytes.buffer, bytes.byteOffset + offset, end - offset).toString('base64')
      clearTimeout(current.expiry)
      if (end === bytes.length) this.videos.delete(transferId)
      else current.expiry = setTimeout(() => this.releaseVideo(transferId), 30_000).unref()
      return { data, total: bytes.length }
    } catch (error) {
      if (current === this.videos.get(transferId)) this.releaseVideo(transferId)
      throw error
    }
  }

  async get(id: string, offset = 0, variant: MediaVariant = 'original') {
    const key = mediaKey(id, variant)
    let url = this.cache.get(key)
    if (url) {
      this.cache.delete(key)
      this.cache.set(key, url)
    } else {
      if (!this.pending.has(key)) {
        this.pending.set(key, this.download(id, variant, key).finally(() => this.pending.delete(key)))
      }
      url = await this.pending.get(key)!
    }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= url.length) throw new Error('图片读取失败')
    return { data: url.slice(offset, offset + imageDownloadChunk), total: url.length }
  }
}
