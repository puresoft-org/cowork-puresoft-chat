import type { StorageApi } from 'orca'
import type { MediaSource } from './chat-media-sources.ts'
import { bindPreference } from './chat-preference.ts'

export function attachmentName(media: Pick<MediaSource, 'kind' | 'filename' | 'mime_type'>) {
  const name = media.filename?.trim()
  if (name) return name
  if (media.kind === 'video') {
    return media.mime_type === 'video/webm' ? 'video.webm' : media.mime_type === 'video/quicktime' ? 'video.mov' : 'video.mp4'
  }
  const sticker = media.kind === 'sticker'
  const extension = media.mime_type?.match(/^image\/(png|jpeg|webp|gif|heic)$/)?.[1]
  return (sticker ? 'sticker.' : 'image.') + (extension || (sticker ? 'webp' : 'png'))
}

export function bindMediaMode(button: HTMLButtonElement, storage: Pick<StorageApi, 'get' | 'set'>,
  changed: (inline: boolean) => void) {
  return bindPreference(button, storage, 'chat:inlineImages', false, changed, next => {
    button.textContent = next ? '内联预览' : '附件缩略'
    button.title = next ? '切换为附件缩略' : '切换为内联预览'
  })
}
