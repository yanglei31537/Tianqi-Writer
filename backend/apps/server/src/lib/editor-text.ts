import { type DefaultTreeAdapterTypes, parseFragment } from "parse5"

const ignored = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "svg",
  "math",
  "textarea",
  "title",
  "xmp",
  "plaintext",
  "noembed",
  "noframes",
])
const blocks = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "div",
  "section",
  "article",
  "li",
  "blockquote",
  "pre",
  "td",
  "th",
  "tr",
  "hr",
])
export interface TextPart {
  end: number
  from: number
  start: number
  to: number
  value: string
}

function visibleElement(
  node: DefaultTreeAdapterTypes.ChildNode
): node is DefaultTreeAdapterTypes.Element {
  return (
    "tagName" in node && !ignored.has(node.tagName) && !node.attrs.some((a) => a.name === "hidden")
  )
}

const paragraphs = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre"])
function* editorNodes(html: string) {
  // Normalize malformed surrogates without shifting source offsets.
  const root = parseFragment(html.toWellFormed(), { sourceCodeLocationInfo: true })
  type Node = DefaultTreeAdapterTypes.ChildNode
  const stack: (Node | null)[] = [...root.childNodes].reverse()
  while (stack.length) {
    const node = stack.pop()
    if (!node) {
      yield "boundary" as const
      continue
    }
    if ("value" in node) {
      if (node.sourceCodeLocation) {
        yield { value: node.value, pos: node.sourceCodeLocation }
      }
      continue
    }
    if (!visibleElement(node)) {
      continue
    }
    if (node.tagName === "br") {
      yield "break" as const
      continue
    }
    if (blocks.has(node.tagName)) {
      yield paragraphs.has(node.tagName) ? ("paragraph" as const) : ("boundary" as const)
      stack.push(null)
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      stack.push(node.childNodes[i])
    }
  }
}

// Keep source offsets for editing. Browser/JS selection indices are UTF-16, end exclusive.
export function editorText(html: string) {
  const parts: TextPart[] = []
  let text = ""
  let started = false
  let boundary = true
  for (const node of editorNodes(html)) {
    if (node === "boundary") {
      boundary = true
      continue
    }
    if (boundary && typeof node !== "string" && !node.value.trim()) {
      continue
    }
    if (started && (boundary || node === "paragraph")) {
      text += "\n"
    }
    started = true
    boundary = false
    if (node === "paragraph") {
      continue
    }
    if (node === "break") {
      text += "\n"
      continue
    }
    const { pos, value } = node
    parts.push({
      start: text.length,
      end: text.length + value.length,
      from: pos.startOffset,
      to: pos.endOffset,
      value,
    })
    text += value
  }
  return { text, parts }
}

// Greedy longest string at each position. Literal matching also handles punctuation in names.
interface Branch<T> {
  children: Map<string, Branch<T>>
  data?: T
}
export function literalMatcher<T>(entries: Iterable<readonly [string, T]>) {
  const root: Branch<T> = { children: new Map() }
  for (const [key, value] of entries) {
    let node = root
    for (const unit of key.split("")) {
      let child = node.children.get(unit)
      if (!child) {
        child = { children: new Map() }
        node.children.set(unit, child)
      }
      node = child
    }
    node.data ??= value
  }
  return function* match(text: string) {
    for (let start = 0; start < text.length; ) {
      let node: Branch<T> | undefined = root
      let data: T | undefined
      let end = start
      for (let i = start; i < text.length; i++) {
        node = node.children.get(text[i])
        if (!node) {
          break
        }
        if (node.data !== undefined) {
          data = node.data
          end = i + 1
        }
      }
      if (data !== undefined) {
        yield { start, end, matched: text.slice(start, end), data }
      }
      start = end > start ? end : start + 1
    }
  }
}
