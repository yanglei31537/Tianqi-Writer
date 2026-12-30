export interface ImportedNovelChapter {
  content: string
  id: string
  title: string
}

const CHAPTER_HEADING_PATTERN =
  /^(?:序章|楔子|引子|前言|后记|尾声|第[\d零〇一二三四五六七八九十百千万两]+[卷部章节回话集篇][^\n]{0,80}|chapter\s+[\divxlcdm]+[^\n]{0,80})$/i
const BYTE_ORDER_MARK_PATTERN = /^\uFEFF/
const WINDOWS_LINE_ENDING_PATTERN = /\r\n?/g

export function splitImportedNovel(text: string): ImportedNovelChapter[] {
  const normalized = text
    .replace(BYTE_ORDER_MARK_PATTERN, "")
    .replace(WINDOWS_LINE_ENDING_PATTERN, "\n")
    .trim()
  if (!normalized) {
    return []
  }
  const lines = normalized.split("\n")
  const chapters: ImportedNovelChapter[] = []
  let title = "正文开篇"
  let buffer: string[] = []

  const push = () => {
    const content = buffer.join("\n").trim()
    if (content) {
      chapters.push({ id: `chapter-${chapters.length + 1}`, title, content })
    }
    buffer = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length <= 100 && CHAPTER_HEADING_PATTERN.test(trimmed)) {
      push()
      title = trimmed
    } else {
      buffer.push(line)
    }
  }
  push()
  return chapters.length > 0 ? chapters : [{ id: "chapter-1", title: "全文", content: normalized }]
}

export async function readChineseTextFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer)
  const replacementCount = [...utf8].filter((character) => character === "�").length
  if (replacementCount <= Math.max(2, utf8.length * 0.002)) {
    return utf8
  }
  try {
    return new TextDecoder("gb18030", { fatal: false }).decode(buffer)
  } catch {
    return utf8
  }
}
