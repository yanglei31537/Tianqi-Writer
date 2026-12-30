import { z } from "zod"
import { ToolProblem } from "./agent-library"
import { formatMarkup } from "./book-markup"
import { editorText } from "./editor-text"

const marks = {
  bold: "加粗",
  italic: "斜体",
  underline: "下划线",
  strike: "删除线",
} as const
const highlights = { yellow: "黄色", green: "绿色", blue: "蓝色", pink: "粉色" }
const blocks = { paragraph: "正文", h1: "一级标题", h2: "二级标题", h3: "三级标题" }
const alignments = { left: "左对齐", center: "居中", right: "右对齐", justify: "两端对齐" }

export const formatTool = {
  access: "write",
  title: "调整章节格式",
  description:
    "只改已有章节的格式，先读原文。默认按 text 定位唯一片段，paragraph 修改其所在整段，明确要求整章时用 document 并省略 text。block 和 align 仅用于整段或整章。false 取消对应样式，none 清除高亮。",
  schema: z.strictObject({
    path: z.string().trim().min(1).max(240).describe("章节路径、章名、章号或「当前章节」"),
    scope: z.enum(["fragment", "paragraph", "document"]).optional(),
    text: z
      .string()
      .min(1)
      .max(10_000)
      .optional()
      .describe("同一段内只出现一次的原文，保留标点和空格"),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    highlight: z.enum(["yellow", "green", "blue", "pink", "none"]).optional(),
    block: z.enum(["paragraph", "h1", "h2", "h3"]).optional(),
    align: z.enum(["left", "center", "right", "justify"]).optional(),
  }),
} as const

export type FormatArgs = z.infer<typeof formatTool.schema>

function parseArgs(raw: unknown) {
  const result = formatTool.schema.safeParse(raw)
  if (!result.success) {
    throw new ToolProblem("格式参数无效。请核对章节、范围和可用样式。")
  }
  const args = result.data
  const { scope = "fragment", text, block, align, highlight } = args
  if (scope === "document") {
    if (text !== undefined) {
      throw new ToolProblem("整章排版请省略 text。要修改指定原文，请改用 fragment 或 paragraph。")
    }
  } else if (!(text?.trim() && text.isWellFormed()) || text.includes("\u0000")) {
    throw new ToolProblem("请用 text 提供同一段中唯一的原文。")
  }
  if (scope === "fragment" && (block || align)) {
    throw new ToolProblem("标题和对齐只能用于整段。请用 paragraph 定位该段。")
  }
  if (
    !(block || align || highlight) &&
    args.bold === undefined &&
    args.italic === undefined &&
    args.underline === undefined &&
    args.strike === undefined
  ) {
    throw new ToolProblem("请至少指定一种要设置或取消的样式。")
  }
  return args
}

export function formatSummary(raw: unknown): string {
  const args = parseArgs(raw)
  const changes: string[] = []
  if (args.block) {
    changes.push(blocks[args.block])
  }
  if (args.align) {
    changes.push(alignments[args.align])
  }
  for (const key of Object.keys(marks) as (keyof typeof marks)[]) {
    if (args[key] !== undefined) {
      changes.push((args[key] ? "" : "取消") + marks[key])
    }
  }
  if (args.highlight) {
    changes.push(args.highlight === "none" ? "取消高亮" : `${highlights[args.highlight]}高亮`)
  }
  let target = "整章"
  if (args.text) {
    const sample = args.text.length > 60 ? `${args.text.slice(0, 60).toWellFormed()}…` : args.text
    target = `「${sample}」${args.scope === "paragraph" ? "所在段落" : ""}`
  }
  return `${target} · ${changes.join("、")}`
}

export function formatChapter(content: string, raw: unknown): string {
  const args = parseArgs(raw)
  if (!content.isWellFormed() || content.includes("\u0000")) {
    throw new ToolProblem("章节含无效字符，未调整格式。")
  }
  const { text, parts } = editorText(content)
  const start = args.text ? text.indexOf(args.text) : 0
  if (start < 0) {
    throw new ToolProblem("原文未命中。请先 file_read 核对标点和空格。")
  }
  if (args.text && text.indexOf(args.text, start + 1) >= 0) {
    throw new ToolProblem("命中多处。请用同一段中只出现一次的完整片段定位。")
  }
  const end = args.text ? start + args.text.length : text.length
  const next = formatMarkup(content, args, parts, start, end)
  if (next !== content && editorText(next).text !== text) {
    throw new ToolProblem("无法保留全部原文，未调整格式。")
  }
  return next
}
