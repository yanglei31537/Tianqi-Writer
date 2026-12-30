// Offline export of the Lucide Feather mark for Tianqi. The compiled assets
// are checked in so regular app builds do not need a native graphics dependency.
import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Feather } from "lucide-react"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

const sharp = createRequire(import.meta.url)(process.env.OPENWRITE_SHARP || "sharp")
const web = fileURLToPath(new URL("public/", import.meta.url))
const desktop = fileURLToPath(new URL("../desktop/icons/", import.meta.url))
const sizes = [16, 20, 24, 28, 32, 36, 40, 48, 56, 60, 64, 72, 80, 96, 128, 192, 256]
const browser = [16, 24, 32, 48, 64]

function artwork(px) {
  // The sidebar glyph occupies 20 of its 32 pixels. At small shell sizes,
  // a slightly heavier line keeps the shaft and the tip legible.
  const size = px < 24 ? 22 : 20
  const weight =
    [
      [16, 2.55],
      [20, 2.25],
      [28, 2.1],
      [40, 1.95],
    ].find(([max]) => px <= max)?.[1] ?? 1.8
  const inset = (32 - size) / 2
  const feather = renderToStaticMarkup(
    createElement(Feather, {
      color: "#ffffff",
      size,
      strokeWidth: weight,
      x: inset,
      y: inset,
    })
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 32 32">
  <!-- Tianqi. Lucide Feather, ISC/MIT. See bundled third-party notices. -->
  <defs>
    <linearGradient id="blue" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#51b4ff"/>
      <stop offset=".52" stop-color="#2289ee"/>
      <stop offset="1" stop-color="#0061d5"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#fff" stop-opacity=".34"/>
      <stop offset=".5" stop-color="#fff" stop-opacity="0"/>
      <stop offset="1" stop-color="#003f99" stop-opacity=".22"/>
    </linearGradient>
  </defs>
  <rect width="32" height="32" rx="9" fill="url(#blue)"/>
  <rect x=".125" y=".125" width="31.75" height="31.75" rx="8.875" fill="none" stroke="url(#rim)" stroke-width=".25"/>
  ${feather}
</svg>
`
}

function render(px) {
  const source = Buffer.from(artwork(px))
  const density = Math.max(72, Math.ceil((72 * 4 * px) / 512))
  const raster = sharp(source, { density }).resize(px, px).ensureAlpha()
  return raster.png({ compressionLevel: 9 }).toBuffer()
}

// For small Windows icons supply BGRA device-independent bitmaps with
// an AND mask. Larger entries use the native PNG compression of Vista+.
async function dib(encoded, px) {
  const raw = await sharp(encoded).ensureAlpha().raw().toBuffer()
  const stride = Math.ceil(px / 32) * 4
  const mask = 40 + raw.length
  const buf = Buffer.alloc(mask + stride * px)
  buf.writeUInt32LE(40, 0)
  buf.writeInt32LE(px, 4)
  buf.writeInt32LE(px * 2, 8)
  buf.writeUInt16LE(1, 12)
  buf.writeUInt16LE(32, 14)
  buf.writeUInt32LE(raw.length, 20)
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const s = ((px - 1 - y) * px + x) * 4
      const d = 40 + (y * px + x) * 4
      buf[d] = raw[s + 2]
      buf[d + 1] = raw[s + 1]
      buf[d + 2] = raw[s]
      buf[d + 3] = raw[s + 3]
      if (raw[s + 3] === 0) {
        // biome-ignore lint/suspicious/noBitwiseOperators: Windows packs each mask byte most significant bit first.
        buf[mask + y * stride + (x >> 3)] |= 0x80 >> (x & 7)
      }
    }
  }
  return buf
}

function ico(keys, images) {
  const head = Buffer.alloc(6 + 16 * keys.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(keys.length, 4)
  let start = head.length
  const entries = keys.map((px, i) => {
    const pos = 6 + i * 16
    const frame = images.get(px)
    head[pos] = head[pos + 1] = px === 256 ? 0 : px
    head.writeUInt16LE(1, pos + 4)
    head.writeUInt16LE(32, pos + 6)
    head.writeUInt32LE(frame.length, pos + 8)
    head.writeUInt32LE(start, pos + 12)
    start += frame.length
    return frame
  })
  return Buffer.concat([head, ...entries])
}

const frames = new Map()
for (const px of sizes) {
  const png = await render(px)
  frames.set(px, px <= 64 ? await dib(png, px) : png)
}
await mkdir(desktop, { recursive: true })
const large = await render(512)
await Promise.all([
  writeFile(join(desktop, "icon.ico"), ico(sizes, frames)),
  writeFile(join(desktop, "icon.png"), large),
  writeFile(join(web, "openwrite.svg"), artwork(512)),
  writeFile(join(web, "openwrite-192.png"), frames.get(192)),
  writeFile(join(web, "openwrite-512.png"), large),
  writeFile(join(web, "favicon.ico"), ico(browser, frames)),
])
console.log("Windows:", sizes.join(", "), "Browser:", browser.join(", "))
