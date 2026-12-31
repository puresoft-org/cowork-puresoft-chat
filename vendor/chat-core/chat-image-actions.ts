export const imageDataPrefix = /^data:image\/(png|gif|jpeg|webp|heic);base64,/

export function base64Bytes(data: string) {
  const decoded = atob(data)
  const bytes = new Uint8Array(decoded.length)
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i)
  return bytes
}

function clipboardPng(image: HTMLImageElement): Blob | Promise<Blob> {
  const { naturalWidth: width, naturalHeight: height, src } = image
  if (!width || !height) throw new Error('图片尚未载入')
  const prefix = imageDataPrefix.exec(src)
  if (!prefix) throw new Error('图片格式不支持')
  if (prefix[1] === 'png') {
    return new Blob([base64Bytes(src.slice(prefix[0].length))], { type: 'image/png' })
  }
  // Use the original pixels, independent of the fitted size, pan and zoom.
  if (width * height > 40_000_000) throw new Error('图片尺寸过大')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法转换图片')
  context.drawImage(image, 0, 0)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = 0
      if (blob?.size) resolve(blob)
      else reject(new Error('无法转换图片'))
    }, 'image/png')
  })
}

export async function copyImage(image: HTMLImageElement | Promise<HTMLImageElement>) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    if (image instanceof Promise) void image.catch(() => {})
    throw new Error('当前环境不支持复制图片')
  }
  // Start the write in the user gesture. Observe conversion failures even if
  // the host rejects the clipboard request before reading the promised data.
  const png = image instanceof Promise ? image.then(clipboardPng) : clipboardPng(image)
  if (png instanceof Promise) void png.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

export function downloadName(name: string, extension: string, fallback: string) {
  const stem = name.split(/[/\\]/).pop()!.replace(/\.[^.]+$/, '').replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim()
  return (stem || fallback) + '.' + extension
}

export function saveImage(src: string, name: string) {
  const format = imageDataPrefix.exec(src)?.[1]
  const link = document.createElement('a')
  if (!format || !('download' in link)) throw new Error('当前环境不支持保存图片')
  const extension = format === 'jpeg' && /\.jpg$/i.test(name) ? 'jpg' : format
  link.download = downloadName(name, extension, 'image')
  link.href = src
  link.click()
}

// One original per slide. Start fetching immediately and share the same bytes
// with copy/save, including while the preview is still on screen. Saving an
// original does not require the browser to support its codec.
export function originalImage(
  displayed: HTMLImageElement,
  load: (() => Promise<string>) | undefined,
  current: () => boolean,
) {
  let bytes: Promise<string> | undefined
  let decoded: Promise<HTMLImageElement> | undefined
  function source() {
    return bytes ??= load!().catch(error => { bytes = undefined; throw error })
  }
  function original() {
    if (!load) return displayed
    return decoded ??= source().then(async src => {
      const image = document.createElement('img')
      image.src = src
      await image.decode()
      return image
    }).catch(error => { decoded = undefined; throw error })
  }
  if (load) void Promise.resolve(original()).then(image => {
    if (current()) displayed.src = image.src
  }).catch(() => { /* Keep the decoded preview. User actions can retry. */ })

  return {
    copy: () => copyImage(original()),
    async save(name: string) {
      const src = load ? await source() : displayed.src
      if (current()) saveImage(src, name)
    },
  }
}
