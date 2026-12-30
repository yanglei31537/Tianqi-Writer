/**
 * Maps positions in a chapter's plain text to positions in the editor document.
 *
 * The server reports check issues and mentions as offsets into the chapter's
 * plain text (one line per paragraph). The editor may have changed since, so
 * every range also carries the quoted text and is re-found by that quote.
 */
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"

interface Segment {
  length: number
  offset: number
  pos: number
}

export interface TextIndex {
  /** Converts an offset in `text` to a document position. */
  posAt(offset: number): number
  /** The document's text, one line per text block. */
  text: string
}

export function buildTextIndex(doc: ProseMirrorNode): TextIndex {
  let text = ""
  let isFirstBlock = true
  const segments: Segment[] = []

  doc.descendants((node, pos) => {
    if (!node.isTextblock) {
      return true
    }
    if (!isFirstBlock) {
      text += "\n"
    }
    isFirstBlock = false
    // An empty paragraph still needs somewhere for its offset to land.
    segments.push({ offset: text.length, pos: pos + 1, length: 0 })
    node.forEach((child, childOffset) => {
      if (child.isText && child.text) {
        segments.push({
          offset: text.length,
          pos: pos + 1 + childOffset,
          length: child.text.length,
        })
        text += child.text
      } else if (child.type.name === "hardBreak") {
        text += "\n"
      }
    })
    return false
  })

  return {
    text,
    posAt(offset) {
      let found = segments[0]
      for (const segment of segments) {
        if (segment.offset > offset) {
          break
        }
        found = segment
      }
      return found ? found.pos + Math.min(Math.max(offset - found.offset, 0), found.length) : 0
    },
  }
}

export interface QuotedRange {
  end: number
  quote: string
  start: number
}

/**
 * Finds where a quoted range is in the current text: at the reported offsets
 * if the text there still matches, otherwise at the nearest occurrence of the
 * quote. Returns null when the quoted text is no longer in the chapter.
 */
export function locateQuote(
  index: TextIndex,
  range: QuotedRange
): { from: number; to: number } | null {
  const { quote } = range
  if (!quote) {
    return null
  }
  let start = -1
  if (index.text.slice(range.start, range.end) === quote) {
    start = range.start
  } else {
    let candidate = index.text.indexOf(quote)
    while (candidate >= 0) {
      if (start < 0 || Math.abs(candidate - range.start) < Math.abs(start - range.start)) {
        start = candidate
      }
      candidate = index.text.indexOf(quote, candidate + 1)
    }
  }
  if (start < 0) {
    return null
  }
  return { from: index.posAt(start), to: index.posAt(start + quote.length) }
}
