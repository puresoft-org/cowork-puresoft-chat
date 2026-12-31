import type { ExtendCard, MediaObject, MediaVariant, Message } from './sdk/types.ts'

// Covers can have a signed URL without a full MediaObject.
export type MediaSource = Pick<MediaObject, 'id' | 'kind'> & Partial<MediaObject>

export function previewVariant(media?: Pick<MediaSource, 'url' | 'preview_url'>): MediaVariant {
  return media?.preview_url && media.preview_url !== media.url ? 'preview' : 'original'
}

export async function loadPreferred<T>(media: MediaSource, load: (variant: MediaVariant) => Promise<T>, signal?: AbortSignal) {
  if (previewVariant(media) === 'preview') {
    try { return { value: await load('preview'), variant: 'preview' as const } }
    catch { signal?.throwIfAborted() }
  }
  return { value: await load('original'), variant: 'original' as const }
}

export function cardMedia(card: ExtendCard): MediaSource[] {
  const media = card.media ?? []
  const byId = new Map(media.map(item => [item.id, item]))
  const items: MediaSource[] = card.media_ids?.length
    ? card.media_ids.map(id => byId.get(id) ?? { id, kind: card.content_type === 'video' ? 'video' : 'image' })
    : media
  const cover = card.cover_media_id || media.find(m => card.cover_url && m.url === card.cover_url)?.id
  if (!cover) return items
  const original = byId.get(cover)
  return [{
    ...original, id: cover, kind: 'image',
    url: card.cover_url || original?.url,
    preview_url: card.cover_preview_url || original?.preview_url,
  }, ...items.filter(m => m.id !== cover)]
}

// Compression can finish without changing the message timestamp. A slower
// history request or send acknowledgement must not undo a ready WS update.
export function keepReadyMedia(old: Message, incoming: Message): Message {
  if (old.id !== incoming.id || old.updated_at !== incoming.updated_at || incoming.status === 'recalled') return incoming
  function media(previous: MediaObject[], next: MediaObject[]) {
    return next.map(item => {
      if (item.preview_url || (item.compression_status && item.compression_status !== 'pending')) return item
      return previous.find(m => m.id === item.id && m.preview_url) ?? item
    })
  }
  const merged = { ...incoming }
  if (old.media?.length && incoming.media?.length) merged.media = media(old.media, incoming.media)
  if (old.extend?.cards?.length && incoming.extend?.cards?.length) {
    const cards = incoming.extend.cards.map(card => {
      const previous = old.extend?.cards?.find(c => c.id === card.id)
      if (!previous) return card
      const next = { ...card }
      if (!card.cover_preview_url && previous.cover_preview_url &&
          (card.cover_media_id ? card.cover_media_id === previous.cover_media_id : card.cover_url === previous.cover_url)) {
        next.cover_preview_url = previous.cover_preview_url
      }
      if (previous.media && card.media) next.media = media(previous.media, card.media)
      return next
    })
    merged.extend = { ...incoming.extend, cards }
  }
  return merged
}
