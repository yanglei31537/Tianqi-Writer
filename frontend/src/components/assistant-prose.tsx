import { memo, type ReactNode } from "react"

// Only closed spans get styled. Leave equations, HTML, URLs and incomplete
// tokens in the text stream. Nothing in an answer becomes a URL or raw HTML.
const INLINE =
  /\\[|*_`#>~]|`[^`\n]+`|\$[^$\n]+\$|(?<![\w*])(\*{1,3})(?![*\s])[^*\n]+(?<![\s\\])\1(?![\w*])|(?<!\w)(_{1,3})(?![_\s])[^_\n]+(?<![\s\\])\2(?!\w)/g

function inline(text: string) {
  const parts: ReactNode[] = []
  let offset = 0
  for (const match of text.matchAll(INLINE)) {
    const { index } = match
    const [value, stars, underscores] = match
    if (index > offset) {
      parts.push(text.slice(offset, index))
    }
    offset = index + value.length
    const width = (stars ?? underscores)?.length
    if (width) {
      const body = value.slice(width, -width)
      parts.push(
        width === 1 ? (
          <em key={index}>{body}</em>
        ) : (
          <strong key={index}>{width === 3 ? <em>{body}</em> : body}</strong>
        )
      )
    } else if (value.startsWith("`")) {
      parts.push(
        <code className="rounded bg-background/70 px-1 py-0.5 font-mono text-[0.9em]" key={index}>
          {value.slice(1, -1)}
        </code>
      )
    } else {
      parts.push(value.startsWith("\\") ? value.slice(1) : value)
    }
  }
  if (!offset) {
    return text
  }
  parts.push(text.slice(offset))
  return parts
}

const NEWLINE = /\r\n?|\n/
const FENCE = /^ {0,3}(`{3,}|~{3,})(?:[ \t]*([\w.+#-]+))?[ \t]*$/
const PROSE_LANGUAGE = /^(?:md|markdown|txt|text|plaintext)$/i
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+)$/
const CLOSING_HASHES = /[ \t]#+$/
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const QUOTE = /^ {0,3}>(?![ \t]*(?:=|\d+(?:\.\d+)?[ \t]*$))[ \t]?/
const ITEM = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])[ \t]+(.+)$/

function fenceEnd(lines: string[], start: number, marker: string) {
  for (let i = start + 1; i < lines.length; i++) {
    const close = FENCE.exec(lines[i])
    if (close?.[1].startsWith(marker) && !close[2]) {
      return i
    }
  }
  return lines.length
}

// Some writing models wrap the entire article in a Markdown code block.
// Unwrap just that layer, including while its final fence is still in flight.
function articleLines(text: string) {
  const lines = text.split(NEWLINE)
  const start = lines.findIndex((line) => line.trim())
  const open = FENCE.exec(lines[start] ?? "")
  if (!open) {
    return lines
  }
  const first = lines.find((line, i) => i > start && line.trim())?.trimStart() ?? ""
  const bareTitle =
    !open[2] && (HEADING.test(first) || first.startsWith("**") || first.startsWith("__"))
  if (!(bareTitle || PROSE_LANGUAGE.test(open[2]))) {
    return lines
  }
  const end = fenceEnd(lines, start, open[1])
  return end < lines.findLastIndex((line) => line.trim()) ? lines : lines.slice(start + 1, end)
}

interface Block {
  next: number
  node: ReactNode
}

function list(lines: string[], start: number, first: RegExpExecArray): Block {
  const ordered = first[1] !== undefined
  const items: ReactNode[] = []
  let next = start
  while (next < lines.length) {
    const item = ITEM.exec(lines[next])
    if (!item || (item[1] !== undefined) !== ordered || RULE.test(lines[next])) {
      break
    }
    items.push(<li key={next}>{inline(item[2])}</li>)
    next++
  }
  return {
    next,
    node: ordered ? (
      <ol
        className="list-decimal space-y-1 pl-6 marker:text-ai"
        key={start}
        start={Number(first[1])}
      >
        {items}
      </ol>
    ) : (
      <ul className="list-disc space-y-1 pl-5 marker:text-ai" key={start}>
        {items}
      </ul>
    ),
  }
}

const CELL_BREAK = /(?<!\\)\|/
const COLUMN_RULE = /^:?-{3,}:?$/

function cells(line: string) {
  const values = line.trim().split(CELL_BREAK)
  if (!values[0]) {
    values.shift()
  }
  if (!values.at(-1)) {
    values.pop()
  }
  return values.map((cell) => cell.trim())
}

function tableRow(values: string[], line: number, Cell: "td" | "th") {
  const columns: ReactNode[] = []
  for (let col = 0; col < values.length; col++) {
    columns.push(
      <Cell className="border border-border px-2 py-1.5 align-top" key={col}>
        {inline(values[col])}
      </Cell>
    )
  }
  return <tr key={line}>{columns}</tr>
}

function table(lines: string[], start: number): Block | undefined {
  if (!(lines[start].includes("|") && lines[start + 1]?.includes("|"))) {
    return
  }
  const headers = cells(lines[start])
  const rules = cells(lines[start + 1])
  if (
    headers.length < 2 ||
    headers.length !== rules.length ||
    rules.some((r) => !COLUMN_RULE.test(r))
  ) {
    return
  }
  const rows: ReactNode[] = []
  let next = start + 2
  while (lines[next]?.includes("|")) {
    const values = cells(lines[next])
    if (values.length !== headers.length) {
      break
    }
    rows.push(tableRow(values, next, "td"))
    next++
  }
  return {
    next,
    node: (
      <div className="max-w-full overflow-x-auto print:overflow-visible" key={start}>
        <table className="w-full border-collapse text-left text-sm leading-6">
          <thead className="bg-background/60">{tableRow(headers, start, "th")}</thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    ),
  }
}

function readBlock(lines: string[], start: number): Block | undefined {
  const line = lines[start]
  const fence = FENCE.exec(line)
  if (fence) {
    const end = fenceEnd(lines, start, fence[1])
    return {
      next: end + 1,
      node: (
        <pre
          className="whitespace-pre-wrap rounded-lg bg-background/70 p-3 font-mono text-[13px] leading-6"
          key={start}
        >
          <code>{lines.slice(start + 1, end).join("\n")}</code>
        </pre>
      ),
    }
  }
  const heading = HEADING.exec(line)
  if (heading) {
    const Heading = HEADINGS[heading[1].length - 1]
    return {
      next: start + 1,
      node: (
        <Heading
          className="break-after-avoid pt-1 font-semibold leading-snug first:pt-0"
          key={start}
        >
          {inline(heading[2].trimEnd().replace(CLOSING_HASHES, "").trimEnd())}
        </Heading>
      ),
    }
  }
  if (RULE.test(line)) {
    return { next: start + 1, node: <hr className="border-border" key={start} /> }
  }
  if (QUOTE.test(line)) {
    const quote: string[] = []
    let next = start
    while (next < lines.length && QUOTE.test(lines[next])) {
      quote.push(lines[next].replace(QUOTE, ""))
      next++
    }
    return {
      next,
      node: (
        <blockquote
          className="whitespace-pre-wrap border-ai/40 border-l-2 pl-3 text-foreground/85"
          key={start}
        >
          {inline(quote.join("\n"))}
        </blockquote>
      ),
    }
  }
  const item = ITEM.exec(line)
  return item ? list(lines, start, item) : table(lines, start)
}

// Avoid re-parsing finished messages on every delta of the current reply.
export const AssistantProse = memo(function Prose({ text }: { text: string }) {
  const lines = articleLines(text)
  const blocks: ReactNode[] = []
  let paragraph = 0
  let i = 0
  while (i <= lines.length) {
    const hasText = lines[i]?.trim()
    const block = hasText ? readBlock(lines, i) : undefined
    if (hasText && !block) {
      i++
      continue
    }
    if (i > paragraph) {
      blocks.push(
        <p className="whitespace-pre-wrap" key={paragraph}>
          {inline(lines.slice(paragraph, i).join("\n"))}
        </p>
      )
    }
    if (block) {
      blocks.push(block.node)
    }
    i = block?.next ?? i + 1
    paragraph = i
  }
  return (
    <div className="min-w-0 max-w-full space-y-3 @md/chat:text-[15px] text-foreground text-sm leading-[1.85] [overflow-wrap:anywhere] [&_h1]:text-[1.25em] [&_h2]:text-[1.13em] [&_strong]:font-semibold">
      {blocks}
    </div>
  )
})
