import { afterEach, describe, expect, it, vi } from "vitest"
import { coverRect, drawCover, encodeCover, loadCoverImage } from "../cover-image"

const center = { x: 0.5, y: 0.5, zoom: 1 }
const jpegPrefix = "data:image/jpeg;base64,"
const shortJpeg = `${jpegPrefix}/9j/2Q==`

function bitmap(width = 1600, height = 1160): ImageBitmap {
  return { width, height, close: vi.fn() }
}

// Only the headers are used here. The browser decoder is stubbed in jsdom.
function png(width = 1600, height = 1160, type = "image/png") {
  const header = new Uint8Array(24)
  header.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const data = new DataView(header.buffer)
  data.setUint32(16, width)
  data.setUint32(20, height)
  return new File([header], "cover.png", { type })
}

function jpeg(width = 1600, height = 1160) {
  const header = new Uint8Array(31)
  // APP1 includes a thumbnail SOF marker to skip, then the real progressive SOF.
  header.set([255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 255, 192, 255, 194, 0, 17, 8])
  const data = new DataView(header.buffer)
  data.setUint16(17, height)
  data.setUint16(19, width)
  return new File([header], "cover.jpg", { type: "image/jpeg" })
}

function webp(chunk: string, bytes: number[]) {
  return new File(
    ["RIFF", new Uint8Array(4), "WEBP", chunk, new Uint8Array(4), new Uint8Array(bytes)],
    "cover.webp",
    {
      type: "image/webp",
    }
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("loadCoverImage", () => {
  it.each([
    ["PNG", png()],
    ["PNG with no MIME type", png(16, 12, "")],
    ["JPEG with metadata", jpeg()],
    ["lossy WebP", webp("VP8 ", [0, 0, 0, 157, 1, 42, 64, 6, 136, 4])],
    ["lossless WebP", webp("VP8L", [47, 63, 198, 33, 1, 0, 0, 0, 0, 0])],
    ["extended WebP", webp("VP8X", [0, 0, 0, 0, 63, 6, 0, 135, 4, 0])],
  ] as const)("decodes %s with orientation and leaves the bitmap open", async (_, file) => {
    const oriented = bitmap(1160, 1600)
    const decode = vi.fn().mockResolvedValue(oriented)
    vi.stubGlobal("createImageBitmap", decode)
    expect(await loadCoverImage(file)).toBe(oriented)
    expect(decode).toHaveBeenCalledWith(file, { imageOrientation: "from-image" })
    expect(oriented.close).not.toHaveBeenCalled()
  })

  it("rejects disguises, mismatched types and malformed files before decoding", async () => {
    const decode = vi.fn()
    vi.stubGlobal("createImageBitmap", decode)
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "cover.png", {
      type: "image/png",
    })
    for (const file of [svg, png(16, 12, "image/jpeg"), png(0, 1), new File([], "empty.jpg")]) {
      await expect(loadCoverImage(file)).rejects.toThrow("无法读取图片")
    }
    expect(decode).not.toHaveBeenCalled()
  })

  it("bounds file size before reading the image", async () => {
    const file = png()
    const read = vi.spyOn(file, "arrayBuffer")
    Object.defineProperty(file, "size", { value: 20 * 1024 * 1024 + 1 })
    await expect(loadCoverImage(file)).rejects.toThrow("20 MiB")
    expect(read).not.toHaveBeenCalled()
  })

  it("accepts the size limits themselves", async () => {
    const file = png(10_000, 5000)
    Object.defineProperty(file, "size", { value: 20 * 1024 * 1024 })
    const image = bitmap(10_000, 5000)
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(image))
    expect(await loadCoverImage(file)).toBe(image)
  })

  it("checks both pixel count and long edge in the header before decoding", async () => {
    const decode = vi.fn()
    vi.stubGlobal("createImageBitmap", decode)
    const extended = webp("VP8X", [0, 0, 0, 0, 0, 0, 1, 0, 0, 0])
    for (const file of [png(8000, 8000), jpeg(1, 16_385), extended]) {
      await expect(loadCoverImage(file)).rejects.toThrow("尺寸过大")
    }
    expect(decode).not.toHaveBeenCalled()
  })

  it("reports decode failures and closes unusable bitmaps", async () => {
    const tooBig = bitmap(9000, 9000)
    const decode = vi
      .fn()
      .mockRejectedValueOnce(new Error("bad image"))
      .mockResolvedValueOnce(tooBig)
    vi.stubGlobal("createImageBitmap", decode)
    await expect(loadCoverImage(png())).rejects.toThrow("无法读取图片")
    await expect(loadCoverImage(png())).rejects.toThrow("尺寸过大")
    expect(tooBig.close).toHaveBeenCalledOnce()
  })
})

describe("coverRect", () => {
  it("centers a wide or tall image without stretching", () => {
    expect(coverRect(bitmap(), center)).toEqual({ x: 400, y: 0, width: 800, height: 1160 })
    expect(coverRect(bitmap(800, 2000), center)).toEqual({ x: 0, y: 420, width: 800, height: 1160 })
  })

  it("maps relative position to the available space after zooming", () => {
    expect(coverRect(bitmap(), { x: 0.25, y: 1, zoom: 2 })).toEqual({
      x: 300,
      y: 580,
      width: 400,
      height: 580,
    })
    expect(coverRect(bitmap(2400, 3480), { x: 2, y: -1, zoom: 4 })).toEqual({
      x: 1600,
      y: 0,
      width: 800,
      height: 1160,
    })
  })

  it("preserves fractional pixels on small images and limits zoom-out", () => {
    const rect = coverRect(bitmap(37, 19), { x: 1, y: 0, zoom: 0 })
    expect(rect.x + rect.width).toBeCloseTo(37)
    expect(rect.height).toBeCloseTo(19)
    expect(rect.width / rect.height).toBeCloseTo(800 / 1160)
  })
})

function mockCanvas() {
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D
  )
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL")
  return { context, encode }
}

describe("drawCover and encodeCover", () => {
  it("previews and exports the same crop over white with no preview resize", () => {
    const { context, encode } = mockCanvas()
    encode.mockReturnValue(shortJpeg)
    const image = bitmap()
    const preview = document.createElement("canvas")
    preview.width = 160
    preview.height = 232
    drawCover(preview, image, center)
    expect(context.fillStyle).toBe("#fff")
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 160, 232)
    expect(context.fillRect).toHaveBeenCalledBefore(context.drawImage)
    expect(encodeCover(image, center)).toBe(shortJpeg)
    expect(context.drawImage.mock.calls).toEqual([
      [image, 400, 0, 800, 1160, 0, 0, 160, 232],
      [image, 400, 0, 800, 1160, 0, 0, 800, 1160],
    ])
    expect(encode.mock.contexts[0]).toMatchObject({ width: 800, height: 1160 })
    expect(image.close).not.toHaveBeenCalled()
  })

  it("keeps the entire artwork sharp and proportional in fit mode, ignoring an earlier pan", () => {
    const { context, encode } = mockCanvas()
    encode.mockReturnValue(shortJpeg)
    const src = bitmap(1600, 1160)
    encodeCover(src, { x: 1, y: 0, zoom: 3, fit: true })
    expect(context.drawImage).toHaveBeenLastCalledWith(src, 0, 0, 1600, 1160, 0, 290, 800, 580)
    const tall = bitmap(400, 2320)
    encodeCover(tall, { ...center, fit: true })
    expect(context.drawImage).toHaveBeenLastCalledWith(tall, 0, 0, 400, 2320, 300, 0, 200, 1160)
    expect(context).toMatchObject({ filter: "none" })
  })
  it("counts the entire data URL, reducing JPEG quality until it fits", () => {
    const { encode } = mockCanvas()
    encode.mockReturnValueOnce(jpegPrefix + "A".repeat(750 * 1024)).mockReturnValueOnce(shortJpeg)
    expect(encodeCover(bitmap(), center)).toBe(shortJpeg)
    expect(encode).toHaveBeenCalledTimes(2)
    expect(encode.mock.calls[0][0]).toBe("image/jpeg")
    expect(Number(encode.mock.calls[1][1])).toBeLessThan(Number(encode.mock.calls[0][1]))
  })

  it("never returns an oversized cover or a fallback non-JPEG", () => {
    const { encode } = mockCanvas()
    encode.mockReturnValue(jpegPrefix + "A".repeat(750 * 1024))
    expect(() => encodeCover(bitmap(), center)).toThrow("750 KiB")
    encode.mockReturnValue("data:image/png;base64,AAAA")
    expect(() => encodeCover(bitmap(), center)).toThrow("无法生成封面")
  })

  it("turns browser encoder errors into an actionable message", () => {
    const { encode } = mockCanvas()
    encode.mockImplementation(() => {
      throw new DOMException("Encoding failed")
    })
    expect(() => encodeCover(bitmap(), center)).toThrow("无法生成封面")
  })
})
