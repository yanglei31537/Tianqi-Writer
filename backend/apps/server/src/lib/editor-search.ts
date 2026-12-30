import { editorText, type TextPart } from "./editor-text"

const special = /[.*+?^${}()|[\]\\]/g
const embeddedTag = /<[a-z!/?]/i
const sizeLimit = 1_000_000
export class ReplaceSizeError extends Error {}
export class InvalidMarkupError extends Error {}

export function literalQuery(query: string, matchCase: boolean) {
  return new RegExp(query.replace(special, "\\$&"), matchCase ? "gu" : "giu")
}

interface Hit {
  end: number
  first: number
  last: number
  match: string
  start: number
}
// Synthetic line breaks between block elements are boundaries, not editable text nodes.
function* hits(text: string, parts: TextPart[], pattern: RegExp): Generator<Hit> {
  let first = 0
  for (const result of text.matchAll(pattern)) {
    const start = result.index
    const end = start + result[0].length
    while (first < parts.length && parts[first].end <= start) {
      first++
    }
    if (!parts[first] || parts[first].start > start) {
      continue
    }
    let last = first
    while (parts[last].end < end && parts[last + 1]?.start === parts[last].end) {
      last++
    }
    if (parts[last].end >= end) {
      yield { start, end, first, last, match: result[0] }
    }
  }
}
export function searchEditor(html: string, pattern: RegExp) {
  const { text, parts } = editorText(html)
  let count = 0
  const samples: { before: string; match: string; after: string }[] = []
  for (const { start, end, match } of hits(text, parts, pattern)) {
    count++
    if (count <= 5) {
      samples.push({
        before: text.slice(Math.max(0, start - 35), start).toWellFormed(),
        match,
        after: text.slice(end, end + 35).toWellFormed(),
      })
    }
  }
  return { count, samples }
}
function escapeText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\u00a0", "&nbsp;")
}
interface Edit {
  at: number
  text: string
}
function render(html: string, parts: TextPart[], edits: Map<number, Edit>) {
  const output: string[] = []
  let from = 0
  for (const [index, edit] of edits) {
    const part = parts[index]
    if (part.from < from || embeddedTag.test(html.slice(part.from, part.to))) {
      throw new InvalidMarkupError()
    }
    output.push(html.slice(from, part.from), escapeText(edit.text + part.value.slice(edit.at)))
    from = part.to
  }
  output.push(html.slice(from))
  const content = output.join("")
  if (new TextEncoder().encode(content).length > sizeLimit) {
    throw new ReplaceSizeError()
  }
  return content
}
export function replaceEditor(html: string, pattern: RegExp, replacement: string) {
  const { text, parts } = editorText(html)
  const edits = new Map<number, Edit>()
  let count = 0
  for (const hit of hits(text, parts, pattern)) {
    if (hit.match === replacement) {
      continue
    }
    count++
    if (count * replacement.length > sizeLimit) {
      throw new ReplaceSizeError()
    }
    // Keep the inline style of the first matched character, never splice markup.
    for (let i = hit.first; i <= hit.last; i++) {
      const part = parts[i]
      const edit = edits.get(i) ?? { at: 0, text: "" }
      const before = part.value.slice(edit.at, Math.max(0, hit.start - part.start))
      edit.text += before + (i === hit.first ? replacement : "")
      edit.at = Math.min(part.value.length, hit.end - part.start)
      edits.set(i, edit)
    }
  }
  return { count, content: count ? render(html, parts, edits) : html }
}
