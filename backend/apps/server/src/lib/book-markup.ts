import { type DefaultTreeAdapterTypes, parseFragment, serializeOuter } from "parse5"
import { ToolProblem } from "./agent-library"
import type { FormatArgs } from "./book-format"
import type { TextPart } from "./editor-text"

type Element = DefaultTreeAdapterTypes.Element
type Node = DefaultTreeAdapterTypes.ChildNode
const palette = { yellow: "#fef08a", green: "#bbf7d0", blue: "#bfdbfe", pink: "#fbcfe8" }
const tags = { bold: "strong", italic: "em", underline: "u", strike: "s" }
type Mark = keyof typeof tags | "highlight"
const styles = new Map<string, Mark>([
  ["strong", "bold"],
  ["b", "bold"],
  ["em", "italic"],
  ["i", "italic"],
  ["u", "underline"],
  ["s", "strike"],
  ["del", "strike"],
  ["strike", "strike"],
  ["mark", "highlight"],
])
const inline = new Set([...styles.keys(), "a", "span", "sub", "sup"])
const paragraphs = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6"])
const containers = new Set(["div", "section", "article", "blockquote", "ul", "ol", "li"])
const alignment = /^text-align\s*:/iu
const complexCss = /["'()\\/]/u
const trailingAlignment = /(?:^|;)\s*text-align:\s*(left|right|center|justify);\s*$/iu
const invalid = () => new ToolProblem("无法安全识别该段的格式，原文未改动。")
const tooLong = () => new ToolProblem("格式调整后超过章节篇幅上限，请缩小调整范围。")

interface Wrapper {
  close: string
  color?: string
  mark?: Mark
  open: string
}

function requested(args: FormatArgs) {
  const updates = new Map<Mark, Wrapper | null>()
  for (const mark of Object.keys(tags) as (keyof typeof tags)[]) {
    if (args[mark] !== undefined) {
      const tag = tags[mark]
      updates.set(mark, args[mark] ? { mark, open: `<${tag}>`, close: `</${tag}>` } : null)
    }
  }
  if (args.highlight === "none") {
    updates.set("highlight", null)
  } else if (args.highlight) {
    const color = palette[args.highlight]
    updates.set("highlight", {
      mark: "highlight",
      color,
      open: `<mark data-color="${color}" style="background-color: ${color}; color: inherit;">`,
      close: "</mark>",
    })
  }
  return updates
}

function updatedStack(stack: Wrapper[], updates: ReturnType<typeof requested>) {
  const next = stack.filter(({ mark, color }) => {
    const change = mark && updates.get(mark)
    return change === undefined || (change !== null && change.color === color)
  })
  for (const [mark, wrapper] of updates) {
    if (wrapper && !next.some((item) => item.mark === mark)) {
      next.push(wrapper)
    }
  }
  return next
}

function escapeText(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\u00a0", "&nbsp;")
}

// Re-open only wrappers whose membership changes at a selection edge. An author
// can remove bold from the middle of a link without losing the link or its italics.
function inlineWriter() {
  let active: Wrapper[] = []
  const output: string[] = []
  let length = 0
  function push(chunk: string) {
    length += chunk.length
    // A single long attribute can be repeated many times by a split mark.
    if (length > 1_000_000) {
      throw tooLong()
    }
    output.push(chunk)
  }
  function write(stack: Wrapper[], body: string) {
    let common = 0
    while (common < active.length && active[common] === stack[common]) {
      common++
    }
    for (let i = active.length - 1; i >= common; i--) {
      push(active[i].close)
    }
    for (let i = common; i < stack.length; i++) {
      push(stack[i].open)
    }
    push(body)
    active = stack
  }
  return {
    write,
    finish() {
      write([], "")
      return output.join("")
    },
  }
}

interface Selection {
  end: number
  parts: Map<number, TextPart>
  start: number
  updates: ReturnType<typeof requested>
}

function renderInline(content: string, block: Element, selection: Selection) {
  const { parts, start, end, updates } = selection
  const writer = inlineWriter()
  let handled = 0
  function text(part: TextPart, stack: Wrapper[], original: string) {
    if (part.end <= start || part.start >= end) {
      writer.write(stack, original)
      return
    }
    handled++
    const changed = updatedStack(stack, updates)
    if (stack.length === changed.length && changed.every((item, i) => item === stack[i])) {
      writer.write(stack, original)
      return
    }
    const from = Math.max(0, start - part.start)
    const to = Math.min(part.value.length, end - part.start)
    if (from) {
      writer.write(stack, escapeText(part.value.slice(0, from)))
    }
    writer.write(changed, escapeText(part.value.slice(from, to)))
    if (to < part.value.length) {
      writer.write(stack, escapeText(part.value.slice(to)))
    }
  }
  function visit(node: Node, stack: Wrapper[]) {
    const pos = node.sourceCodeLocation
    if (!pos || stack.length > 64) {
      throw invalid()
    }
    const original = content.slice(pos.startOffset, pos.endOffset)
    const part = parts.get(pos.startOffset)
    if ("value" in node && part) {
      text(part, stack, original)
      return
    }
    if (
      !("tagName" in node && inline.has(node.tagName) && node.childNodes.length) ||
      node.attrs.some((attr) => attr.name === "hidden")
    ) {
      writer.write(stack, original)
      return
    }
    const loc = node.sourceCodeLocation
    if (!(loc?.startTag && loc.endTag)) {
      throw invalid()
    }
    const inner = [
      ...stack,
      {
        open: content.slice(loc.startOffset, loc.startTag.endOffset),
        close: content.slice(loc.endTag.startOffset, loc.endOffset),
        mark: styles.get(node.tagName),
        color:
          node.tagName === "mark"
            ? node.attrs.find((a) => a.name === "data-color")?.value
            : undefined,
      },
    ]
    for (const child of node.childNodes) {
      visit(child, inner)
    }
  }
  for (const child of block.childNodes) {
    visit(child, [])
  }
  return { body: writer.finish(), handled }
}

function setAlignment(block: Element, align: NonNullable<FormatArgs["align"]>) {
  const style = block.attrs.find((attr) => attr.name === "style")
  const desired = `text-align: ${align};`
  if (!style) {
    block.attrs.push({ name: "style", value: desired })
    return true
  }
  // Quoted CSS and data URLs may themselves contain semicolons. Preserve those
  // declarations verbatim and update only the final alignment override.
  if (complexCss.test(style.value)) {
    const trailing = style.value.match(trailingAlignment)
    if (trailing?.[1] === align) {
      return false
    }
    const prefix = style.value.slice(0, trailing?.index).trimEnd()
    style.value = `${prefix}${prefix.endsWith(";") ? "" : ";"} ${desired}`
    return true
  }
  const declarations = style.value
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
  const other = declarations.filter((s) => !alignment.test(s))
  if (
    declarations.length === other.length + 1 &&
    declarations.some((s) => alignment.test(s) && s.split(":")[1].trim().toLowerCase() === align)
  ) {
    return false
  }
  style.value = [...other, desired].join("; ")
  return true
}

function renderBlock(content: string, node: Element, args: FormatArgs, body: string) {
  const loc = node.sourceCodeLocation
  if (!(loc?.startTag && loc.endTag)) {
    throw invalid()
  }
  let tagName = node.tagName
  if (args.block) {
    tagName = args.block === "paragraph" ? "p" : args.block
  }
  if (tagName !== "p" && node.parentNode?.nodeName === "li" && tagName !== node.tagName) {
    throw new ToolProblem("列表项不能直接改为标题，请先选择列表外的正文段落。")
  }
  const aligned = args.align && setAlignment(node, args.align)
  if (tagName === node.tagName && !aligned) {
    return (
      content.slice(loc.startOffset, loc.startTag.endOffset) +
      body +
      content.slice(loc.endTag.startOffset, loc.endOffset)
    )
  }
  const shell = serializeOuter({ ...node, tagName, nodeName: tagName, childNodes: [] })
  const close = `</${tagName}>`
  return shell.slice(0, -close.length) + body + close
}

function* blocks(content: string) {
  const root = parseFragment(content, { sourceCodeLocationInfo: true })
  const stack = [...root.childNodes].reverse()
  while (stack.length) {
    const node = stack.pop()
    if (!(node && "tagName" in node) || node.attrs.some((a) => a.name === "hidden")) {
      continue
    }
    if (paragraphs.has(node.tagName)) {
      yield node
    } else if (containers.has(node.tagName)) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push(node.childNodes[i])
      }
    }
  }
}

function locateSelection(parts: TextPart[], start: number, end: number, anchored: boolean) {
  const selected = parts.filter((part) => part.start < end && part.end > start)
  const first = selected[0]
  const last = selected.at(-1)
  if (!(first && last) || (anchored && (first.start > start || last.end < end))) {
    throw new ToolProblem("请在同一段中选取有文字的片段。")
  }
  return { first, last, count: selected.length }
}

export function formatMarkup(
  content: string,
  args: FormatArgs,
  parts: TextPart[],
  start: number,
  end: number
) {
  const { first, last, count } = locateSelection(parts, start, end, !!args.text)
  const fragment = (args.scope ?? "fragment") === "fragment"
  const selection: Selection = {
    parts: new Map(parts.map((part) => [part.from, part])),
    updates: requested(args),
    start: fragment ? start : 0,
    end: fragment ? end : Number.POSITIVE_INFINITY,
  }
  const output: string[] = []
  let cursor = 0
  let handled = 0
  let length = content.length
  for (const node of blocks(content)) {
    const loc = node.sourceCodeLocation
    if (!loc || (args.text && (first.from < loc.startOffset || last.to > loc.endOffset))) {
      continue
    }
    if (loc.startOffset < cursor) {
      throw invalid()
    }
    const result = renderInline(content, node, selection)
    if (!result.handled) {
      continue
    }
    const rendered = renderBlock(content, node, args, result.body)
    length += rendered.length - (loc.endOffset - loc.startOffset)
    if (length > 1_000_000) {
      throw tooLong()
    }
    output.push(content.slice(cursor, loc.startOffset), rendered)
    cursor = loc.endOffset
    handled += result.handled
  }
  if (!handled || (fragment && handled !== count)) {
    throw new ToolProblem("请在同一正文段落或标题中定位文字，不能跨段或修改代码。")
  }
  output.push(content.slice(cursor))
  return output.join("")
}
