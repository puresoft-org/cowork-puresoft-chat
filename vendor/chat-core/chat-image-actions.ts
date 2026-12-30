// Only the original, decoded image returned by chat.getImageData reaches the lightbox.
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

export async function copyImage(image: HTMLImageElement) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前环境不支持复制图片')
  }
  // Start the write in the user gesture. Observe conversion failures even if
  // the host rejects the clipboard request before reading the promised data.
  const png = clipboardPng(image)
  if (png instanceof Promise) void png.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}

export function saveImage(src: string, name: string) {
  const format = imageDataPrefix.exec(src)?.[1]
  const link = document.createElement('a')
  if (!format || !('download' in link)) throw new Error('当前环境不支持保存图片')
  const stem = name.split(/[/\\]/).pop()!.replace(/\.[^.]+$/, '').replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim()
  const extension = format === 'jpeg' && /\.jpg$/i.test(name) ? 'jpg' : format
  link.download = (stem || 'image') + '.' + extension
  link.href = src
  link.click()
}
