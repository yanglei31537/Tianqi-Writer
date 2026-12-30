/**
 * Mirrored in both builds as lib/manuscript.ts. Parse only the small subset
 * accepted for AI chapter drafts. Never process stored editor HTML or notes.
 */
const lineBreak = /\r\n?|\n/u
const openingFence = /^(```|~~~)\s*(?:markdown|md|text|txt|plaintext)?$/iu
const heading = /^(#{1,6})\s+(.+)$/u
const strong = /(?<![\\*])\*\*(?![\s*])([^*]*?[^\s*\\])\*\*(?!\*)/gu
const operand = /[a-z0-9_]/iu
const divider = /^(?:\*{3,}|-{3,}|_{3,}|\*(?:\s+\*){2,})$/u

interface Run {
  bold: boolean
  text: string
}

export interface ManuscriptBlock {
  centered: boolean
  runs: Run[]
  tag: "h2" | "h3" | "p"
}

function inline(text: string): Run[] {
  const runs: Run[] = []
  let start = 0
  for (const match of text.matchAll(strong)) {
    const end = match.index + match[0].length
    // Preserve exponent chains such as x**2**3.
    if (operand.test(text.charAt(match.index - 1)) && operand.test(text.charAt(end))) {
      continue
    }
    if (start < match.index) {
      runs.push({ text: text.slice(start, match.index), bold: false })
    }
    runs.push({ text: match[1], bold: true })
    start = end
  }
  if (start < text.length) {
    runs.push({ text: text.slice(start), bold: false })
  }
  return runs
}

function block(line: string): ManuscriptBlock {
  const match = heading.exec(line)
  if (match) {
    return { tag: match[1] === "#" ? "h2" : "h3", runs: inline(match[2]), centered: false }
  }
  return { tag: "p", runs: inline(line), centered: divider.test(line) }
}

export function parseManuscript(text: string, title?: string): ManuscriptBlock[] {
  // The editor supplies the two-character indent, including for dialogue.
  const lines = text
    .split(lineBreak)
    .map((line) => line.trim())
    .filter(Boolean)
  const fence = openingFence.exec(lines[0] ?? "")?.[1]
  if (fence && lines.indexOf(fence, 1) === lines.length - 1 && lines.length > 1) {
    lines.pop()
    lines.shift()
  }
  const blocks = lines.map(block)
  const first = blocks[0]
  if (
    title &&
    blocks.length > 1 &&
    (first.tag !== "p" || (first.runs.length === 1 && first.runs[0].bold)) &&
    manuscriptText([first]) === title.trim()
  ) {
    blocks.shift()
  }
  return blocks
}

export function manuscriptText(blocks: ManuscriptBlock[]): string {
  return blocks.map(({ runs }) => runs.map((run) => run.text).join("")).join("\n")
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

export function manuscriptHtml(blocks: ManuscriptBlock[]): string {
  return blocks
    .map(({ tag, centered, runs }) => {
      const align = centered ? ' style="text-align: center;"' : ""
      const content = runs
        .map(({ bold, text }) => {
          const safe = escapeHtml(text)
          return bold ? `<strong>${safe}</strong>` : safe
        })
        .join("")
      return `<${tag}${align}>${content}</${tag}>`
    })
    .join("")
}
