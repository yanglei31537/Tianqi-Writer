import { Buffer } from "node:buffer"
import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { project } from "../db/schema"

const maxBytes = 750 * 1024
const maxEncoded = Math.ceil(maxBytes / 3) * 4
const prefix = "data:image/jpeg;base64,"
const taggedPrefix = "data:image/jpeg;v="
const versionLength = 32
const headerLength = taggedPrefix.length + versionLength + ";base64,".length
const tagged = /^data:image\/jpeg;v=([a-f0-9]{32});base64,/
const localPath = /^\/(?!\/)[^\s\\]+$/u
const localOrigin = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/

// Keep the digest with the image so that changing it is a single atomic write.
// The shelf and project details only need the short data URL header. Untagged
// JPEGs in older libraries are validated and versioned without rewriting them.
export const coverSummary = sql<string | null>`case
  when substr(${project.coverImage}, 1, ${taggedPrefix.length}) = ${taggedPrefix}
    then substr(${project.coverImage}, 1, ${headerLength})
  else ${project.coverImage} end`

function validFrame(bytes: Buffer, start: number, size: number, uploading: boolean) {
  if (size < 11 || bytes[start + 2] !== 8) {
    return false
  }
  const components = bytes[start + 7]
  if ((components !== 1 && components !== 3) || size !== 8 + 3 * components) {
    return false
  }
  const h = bytes.readUInt16BE(start + 3)
  const w = bytes.readUInt16BE(start + 5)
  return uploading ? w === 800 && h === 1160 : w > 0 && h > 0 && w <= 4096 && h <= 4096
}

// Compressed scans can contain escaped FF bytes and restart markers.
function scanEnd(bytes: Buffer, start: number) {
  let i = bytes.indexOf(0xff, start)
  while (i >= 0) {
    const marker = bytes[i + 1]
    if (marker !== 0 && !(marker >= 0xd0 && marker <= 0xd7)) {
      return i
    }
    i = bytes.indexOf(0xff, i + 2)
  }
  return -1
}

// Baseline or progressive Huffman JPEGs, including the optional APP/COM segments.
const markers = new Set([0xc0, 0xc2, 0xc4, 0xda, 0xdb, 0xdd, 0xfe])
function segment(bytes: Buffer, pos: number) {
  const marker = bytes[pos + 1]
  if (bytes[pos] !== 0xff || !(markers.has(marker) || (marker >= 0xe0 && marker <= 0xef))) {
    return null
  }
  const start = pos + 2
  const size = bytes.readUInt16BE(start)
  const end = start + size
  if (size < 2 || end > bytes.length - 2) {
    return null
  }
  if (marker !== 0xda) {
    return { marker, start, size, end }
  }
  if (size < 8 || size !== 6 + 2 * bytes[start + 2]) {
    return null
  }
  const next = scanEnd(bytes, end)
  return next > end ? { marker, start, size, end: next } : null
}

function validJpeg(bytes: Buffer, uploading: boolean) {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xff_d8) {
    return false
  }
  let frame = false
  let scan = false
  let quantization = false
  let huffman = false
  let pos = 2
  while (pos + 4 <= bytes.length) {
    const item = segment(bytes, pos)
    if (!item) {
      return false
    }
    const { marker, start, size, end } = item
    switch (marker) {
      case 0xc0:
      case 0xc2:
        if (frame || !validFrame(bytes, start, size, uploading)) {
          return false
        }
        frame = true
        break
      case 0xdb:
        quantization = size >= 67
        break
      case 0xc4:
        huffman = size >= 20
        break
      case 0xda:
        if (!(frame && quantization && huffman)) {
          return false
        }
        scan = true
        break
      default:
        break
    }
    pos = end
  }
  return scan && pos === bytes.length - 2 && bytes.readUInt16BE(pos) === 0xff_d9
}

function decode(encoded: string, uploading: boolean) {
  if (!encoded || encoded.length > maxEncoded || encoded.length % 4 !== 0) {
    return null
  }
  const bytes = Buffer.from(encoded, "base64")
  if (bytes.toString("base64") !== encoded || !validJpeg(bytes, uploading)) {
    return null
  }
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, versionLength)
  return { bytes, version }
}

export function prepareCover(value: unknown, origin: string | undefined) {
  if (value === undefined) {
    return { value }
  }
  if (origin && !localOrigin.test(origin)) {
    return { error: "封面只能在本机设置。", status: 403 as const }
  }
  if (value === null) {
    return { value }
  }
  if (typeof value === "string" && value.length > prefix.length + maxEncoded) {
    return { error: "封面超过 750 KiB，请重新选择图片。", status: 413 as const }
  }
  const data =
    typeof value === "string" && value.startsWith(prefix) ? value.slice(prefix.length) : ""
  const cover = decode(data, true)
  if (!cover) {
    return { error: "请使用 800 × 1160 像素的 JPEG 封面。", status: 400 as const }
  }
  return { value: `${taggedPrefix}${cover.version};base64,${data}` }
}

export function readCover(value: string | null | undefined) {
  if (value?.startsWith(prefix)) {
    return decode(value.slice(prefix.length), false)
  }
  const version = value && tagged.exec(value)?.[1]
  if (!version) {
    return null
  }
  const cover = decode(value.slice(headerLength), true)
  return cover?.version === version ? cover : null
}

export function coverUrl(id: string, summary: string | null) {
  if (!summary || localPath.test(summary)) {
    return summary || null
  }
  const version = tagged.exec(summary)?.[1] ?? readCover(summary)?.version
  return version ? `/api/projects/${encodeURIComponent(id)}/cover?v=${version}` : null
}
