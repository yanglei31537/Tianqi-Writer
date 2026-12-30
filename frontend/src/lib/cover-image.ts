export interface CoverPosition {
  fit?: boolean
  x: number
  y: number
  zoom: number
}

interface Size {
  height: number
  width: number
}

const COVER_WIDTH = 800
const COVER_HEIGHT = 1160
const MAX_URL_LENGTH = 750 * 1024
const JPEG_PREFIX = "data:image/jpeg;base64,"
const INVALID_IMAGE = "无法读取图片，请选择完整的 PNG、JPEG 或 WebP 文件。"
const EXPORT_FAILED = "无法生成封面，请换一张图片重试。"

// Inspect dimensions before asking the browser to allocate the decoded pixels.
function jpegSize(data: DataView): Size | undefined {
  let offset = 2
  while (offset + 4 <= data.byteLength && data.getUint8(offset) === 0xff) {
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) {
      offset++
    }
    if (offset + 3 > data.byteLength) {
      return
    }
    const marker = data.getUint8(offset++)
    if (marker === 0xda || marker === 0xd9) {
      return
    }
    const length = data.getUint16(offset)
    if (length < 2 || offset + length > data.byteLength) {
      return
    }
    // SOF markers carry dimensions. Skip EXIF, thumbnails and other metadata by length.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) {
        return
      }
      return { width: data.getUint16(offset + 5), height: data.getUint16(offset + 3) }
    }
    offset += length
  }
}

function webpSize(data: DataView): Size | undefined {
  const range = 2 ** 14 // VP8/VP8L store each dimension in 14 bits.
  switch (data.getUint32(12)) {
    case 0x56_50_38_58: // VP8X, 24-bit little-endian canvas dimensions minus one.
      return {
        width: 1 + data.getUint16(24, true) + data.getUint8(26) * 65_536,
        height: 1 + data.getUint16(27, true) + data.getUint8(29) * 65_536,
      }
    case 0x56_50_38_4c: {
      // VP8L
      if (data.getUint8(20) !== 0x2f) {
        return
      }
      const bits = data.getUint32(21, true)
      return { width: 1 + (bits % range), height: 1 + (Math.floor(bits / range) % range) }
    }
    case 0x56_50_38_20: // VP8
      if (data.getUint16(23) !== 0x9d_01 || data.getUint8(25) !== 0x2a) {
        return
      }
      return {
        width: data.getUint16(26, true) % range,
        height: data.getUint16(28, true) % range,
      }
    default:
      return
  }
}

function imageSize(data: DataView, type: string): Size | undefined {
  if (data.byteLength < 24) {
    return
  }
  if (
    (!type || type === "image/png") &&
    data.getUint32(0) === 0x89_50_4e_47 &&
    data.getUint32(4) === 0x0d_0a_1a_0a &&
    data.getUint32(8) === 13 &&
    data.getUint32(12) === 0x49_48_44_52
  ) {
    return { width: data.getUint32(16), height: data.getUint32(20) }
  }
  if ((!type || type === "image/jpeg") && data.getUint16(0) === 0xff_d8) {
    return jpegSize(data)
  }
  if (
    (!type || type === "image/webp") &&
    data.byteLength >= 30 &&
    data.getUint32(0) === 0x52_49_46_46 &&
    data.getUint32(8) === 0x57_45_42_50
  ) {
    return webpSize(data)
  }
}

function checkSize(size: Size | undefined): void {
  if (!(size && size.width > 0 && size.height > 0)) {
    throw new Error(INVALID_IMAGE)
  }
  if (Math.max(size.width, size.height) > 16_384 || size.width * size.height > 50_000_000) {
    throw new Error("图片尺寸过大，请将长边缩至 16,384 像素以内，总像素控制在 5,000 万以内。")
  }
}

/** The caller owns the returned bitmap and should close it when it leaves the editor. */
export async function loadCoverImage(file: File): Promise<ImageBitmap> {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error("图片过大，请选择不超过 20 MiB 的图片。")
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("当前浏览器无法处理封面，请使用新版浏览器打开。")
  }
  const size = await file.arrayBuffer().then(
    (bytes) => imageSize(new DataView(bytes), file.type),
    () => undefined
  )
  checkSize(size)
  let image: ImageBitmap
  try {
    image = await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch {
    throw new Error(INVALID_IMAGE)
  }
  try {
    checkSize(image)
    return image
  } catch (error) {
    image.close()
    throw error
  }
}

function relative(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5
}

export function coverRect(image: Size, position: CoverPosition) {
  checkSize(image)
  const zoom = Number.isFinite(position.zoom) ? Math.min(3, Math.max(1, position.zoom)) : 1
  const scale = Math.min(image.width / COVER_WIDTH, image.height / COVER_HEIGHT) / zoom
  const width = Math.min(image.width, COVER_WIDTH * scale)
  const height = Math.min(image.height, COVER_HEIGHT * scale)
  return {
    x: (image.width - width) * relative(position.x),
    y: (image.height - height) * relative(position.y),
    width,
    height,
  }
}

export function drawCover(
  canvas: HTMLCanvasElement,
  image: ImageBitmap,
  position: CoverPosition
): void {
  const context = canvas.getContext("2d")
  if (!context) {
    throw new Error(EXPORT_FAILED)
  }
  const { x, y, width, height } = coverRect(
    image,
    position.fit ? { x: 0.5, y: 0.5, zoom: 1 } : position
  )
  context.fillStyle = "#fff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = "high"
  if (!position.fit) {
    context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height)
    return
  }
  // Extend the cover's own colors into the margins, leaving the full artwork sharp.
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height)
  const w = image.width * scale
  const h = image.height * scale
  const left = (canvas.width - w) / 2
  const top = (canvas.height - h) / 2
  if (left > 0.5 || top > 0.5) {
    const blur = canvas.width * 0.04
    const pad = blur * 3
    context.filter = `blur(${blur}px)`
    context.drawImage(
      image,
      x,
      y,
      width,
      height,
      -pad,
      -pad,
      canvas.width + 2 * pad,
      canvas.height + 2 * pad
    )
    context.filter = "none"
    context.fillRect(left, top, w, h)
  }
  context.drawImage(image, 0, 0, image.width, image.height, left, top, w, h)
}

export function encodeCover(image: ImageBitmap, position: CoverPosition): string {
  const canvas = document.createElement("canvas")
  canvas.width = COVER_WIDTH
  canvas.height = COVER_HEIGHT
  drawCover(canvas, image, position)
  for (const quality of [0.92, 0.84, 0.74, 0.62, 0.48, 0.3]) {
    let url: string
    try {
      url = canvas.toDataURL("image/jpeg", quality)
    } catch {
      throw new Error(EXPORT_FAILED)
    }
    if (!url.startsWith(JPEG_PREFIX) || url.length === JPEG_PREFIX.length) {
      throw new Error(EXPORT_FAILED)
    }
    // The stored data URL is ASCII. Include the prefix and base64 overhead in the cap.
    if (url.length <= MAX_URL_LENGTH) {
      return url
    }
  }
  throw new Error("封面压缩后仍超过 750 KiB，请换一张细节较少的图片。")
}
