import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChatImages } from '../vendor/chat-core/chat-images.ts'
import { cardMedia, loadPreferred, previewVariant } from '../vendor/chat-core/chat-media-sources.ts'
import type { ExtendCard, MediaObject } from '../vendor/chat-core/sdk/types.ts'
import { PuresoftUserClient } from '../vendor/chat-core/sdk/user.ts'

const original = 'https://store.invalid/original?signature=renewed'
const preview = 'https://store.invalid/preview?signature=renewed'
const links = {
  url: original, preview_url: preview, thumbnail_url: null, compression_status: 'ready' as const,
  compressed_mime_type: 'image/webp', compressed_size_bytes: 12, compressed_width: 3, compressed_height: 2,
}
const photo: MediaObject = {
  ...links, id: 'a', kind: 'image', filename: 'a.png', size_bytes: 30, mime_type: 'image/png',
  width: 6, height: 4, duration_ms: 0, expires_at: '2026-01-01T00:00:00Z',
}

test('preview selection, old messages, same URL and failed preview fallback', async () => {
  assert.equal(previewVariant(photo), 'preview')
  for (const preview_url of [undefined, '', original]) {
    assert.equal(previewVariant({ url: original, preview_url }), 'original')
  }
  const requests: string[] = []
  const retry = await loadPreferred(photo, async variant => {
    requests.push(variant)
    if (variant === 'preview') throw new Error('expired')
    return 42
  })
  assert.deepEqual(retry, { value: 42, variant: 'original' })
  assert.deepEqual(requests, ['preview', 'original'])
  const controller = new AbortController()
  await assert.rejects(loadPreferred(photo, async variant => {
    requests.push(variant)
    controller.abort()
    throw new Error()
  }, controller.signal), { name: 'AbortError' })
  assert.equal(requests.length, 3)
})

test('card covers use their own preview, deduplicate the album and respect media_ids order', () => {
  const card: ExtendCard = {
    id: 'card', status: 'ready', kind: 'social_link', platform: 'douyin', source_url: 'https://example.invalid',
    cover_media_id: 'a', cover_url: 'cover', cover_preview_url: 'small', media_ids: ['c', 'a', 'b'],
    media: [photo, { ...photo, id: 'b' }, { ...photo, id: 'c', kind: 'video' }],
  }
  const [cover, movie, last] = cardMedia(card)
  assert.deepEqual([cover.id, movie.id, last.id], ['a', 'c', 'b'])
  assert.deepEqual([cover.url, cover.preview_url, movie.kind, last.preview_url], ['cover', 'small', 'video', preview])
  assert.equal(cardMedia({ ...card, media: [], cover_preview_url: null })[0].url, 'cover')
})

test('renew signed media by ID, keep pending and cached requests separate and never send bearer to storage', async () => {
  const storage: string[] = []
  const client = new PuresoftUserClient({
    accessToken: 'fixture',
    async fetch(input, init) {
      const url = String(input)
      if (url.endsWith('/api/v1/media/a/url')) {
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture')
        return Response.json({ ...links, expires_in: 60 })
      }
      storage.push(url)
      assert.equal(new Headers(init?.headers).has('authorization'), false)
      assert.equal(init?.credentials, 'omit')
      assert.equal(init?.redirect, 'error')
      return new Response(url === preview ? 'GIF89a' : Buffer.from('89504e470d0a1a0a', 'hex'))
    },
  })
  assert.deepEqual(await client.getMediaUrl('a'), { ...links, expires_in: 60 })
  const images = new ChatImages(client, new AbortController().signal)
  const [a, b, c] = await Promise.all([images.get('a', 0, 'preview'), images.get('a'), images.get('a', 0, 'preview')])
  assert.deepEqual(a, c)
  assert.match(a.data, /^data:image\/gif/)
  assert.match(b.data, /^data:image\/png/)
  assert.deepEqual(await images.get('a', 0, 'preview'), a)
  assert.equal((await images.get('a', 5, 'original')).data, b.data.slice(5))
  assert.deepEqual(storage.sort(), [original, preview])
})

test('a missing preview cannot poison the preview cache when compression finishes', async () => {
  let ready = false
  const client = new PuresoftUserClient({
    accessToken: 'fixture',
    async fetch(input) {
      const url = String(input)
      if (url.endsWith('/media/a/url')) return Response.json(ready ? links : { url: original })
      return new Response(url === preview ? 'GIF89a' : 'GIF87a')
    },
  })
  const images = new ChatImages(client, new AbortController().signal)
  const get = (variant: 'preview' | 'original') => images.get('a', 0, variant)
  const initial = await loadPreferred(photo, get)
  assert.equal(initial.variant, 'original')
  ready = true
  const updated = await loadPreferred(photo, get)
  assert.equal(updated.variant, 'preview')
  assert.notEqual(updated.value.data, initial.value.data)
})

test('two video transfers never mix chunks and closing cancels only the selected transfer', async () => {
  const client = new PuresoftUserClient({
    accessToken: 'fixture',
    async fetch(input, init) {
      const url = String(input)
      if (url.endsWith('/media/slow/url')) return new Promise((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
      if (url.endsWith('/media/v/url')) return Response.json(links)
      return new Response(Buffer.alloc(512 * 1024 + 1, url === preview ? 1 : 2))
    },
  })
  const images = new ChatImages(client, new AbortController().signal)
  const slow = images.videoPart('slow', 0, 'original', 'x')
  await Promise.all([images.videoPart('v', 0, 'preview', 'p'), images.videoPart('v', 0, 'original', 'o')])
  images.releaseVideo('x')
  await assert.rejects(slow, { name: 'AbortError' })
  await assert.rejects(images.videoPart('v', 512 * 1024, 'original', 'p'))
  assert.equal((await images.videoPart('v', 512 * 1024, 'preview', 'p')).data, 'AQ==')
  assert.equal((await images.videoPart('v', 512 * 1024, 'original', 'o')).data, 'Ag==')
  await assert.rejects(images.videoPart('v', 512 * 1024, 'original', 'o'))
})

test('URL-only card covers are bound by the worker, fetched without credentials and separated by variant', async () => {
  const calls: string[] = []
  const client = new PuresoftUserClient({
    accessToken: 'fixture',
    async fetch(input, init) {
      calls.push(String(input))
      assert.equal(new Headers(init?.headers).has('authorization'), false)
      return new Response('GIF89a')
    },
  })
  const images = new ChatImages(client, new AbortController().signal)
  const card = images.bindCover({
    id: 'card', status: 'ready', kind: 'social_link', platform: 'douyin', source_url: 'https://example.invalid',
    cover_url: original, cover_preview_url: preview,
  })
  const [cover] = cardMedia(card)
  await images.get(cover.id, 0, previewVariant(cover))
  await images.get(cover.id)
  assert.deepEqual(calls, [preview, original])
})
