import type { AgentQuestion, ProjectAgentToolCall } from "./project-agent-protocol"

const NEW_BOOK_WORKFLOW_PATTERN = /[【「]?新书启航[】」]?/u
const NUMBERED_QUESTION_PATTERN =
  /^(?:问题\s*)?(?:\d+|[一二三四五六七八九十]+)[.\u3001:：）)]\s*(.+)$/u
const OPTION_LINE_PATTERN = /^(?:[-*•·]|[A-Da-d][.\u3001:：）)]|[（(][A-Da-d][）)])\s*(.+)$/u
const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s*/u
const MARKDOWN_LEADING_EMPHASIS_PATTERN = /^\*{1,2}/u
const MARKDOWN_TRAILING_EMPHASIS_PATTERN = /\*{1,2}$/u
const QUESTION_END_PATTERN = /[?？]$/u
const BARE_QUESTION_PATTERN = /^(?:问题\s*)?[^?？]{2,160}[?？]$/u
const QUESTION_PREFIX_PATTERN = /^问题\s*[:：]?\s*/u
const LINE_BREAK_PATTERN = /\r?\n/u
const MAX_PLAIN_TEXT_QUESTIONS = 3
const MAX_PLAIN_TEXT_OPTIONS = 4
const MAX_QUESTION_CONTEXT_CHARS = 12_000
const FINAL_CONFIRMATION_OPTION_PATTERN = /(?:确认|初始化|confirm)/iu
const REVISION_OPTION_PATTERN = /(?:修改|revise)/iu
const FINAL_CONFIRMATION_QUESTION = "这套开书方案是否确认并初始化？"

interface ConversationMessage {
  content: string
}

export function isNewBookWorkflow(messages: ConversationMessage[]): boolean {
  return messages.some((message) => NEW_BOOK_WORKFLOW_PATTERN.test(message.content))
}

function cleanMarkdownLabel(value: string): string {
  return value
    .trim()
    .replace(MARKDOWN_HEADING_PATTERN, "")
    .replace(MARKDOWN_LEADING_EMPHASIS_PATTERN, "")
    .replace(MARKDOWN_TRAILING_EMPHASIS_PATTERN, "")
    .trim()
}

function questionFromLine(value: string): string | null {
  const cleaned = cleanMarkdownLabel(value)
  const numbered = NUMBERED_QUESTION_PATTERN.exec(cleaned)?.[1]
  if (numbered) {
    const question = cleanMarkdownLabel(numbered)
    return QUESTION_END_PATTERN.test(question) ? question : null
  }
  if (BARE_QUESTION_PATTERN.test(cleaned)) {
    return cleaned.replace(QUESTION_PREFIX_PATTERN, "")
  }
  return null
}

function optionFromLine(value: string): string | null {
  const option = OPTION_LINE_PATTERN.exec(value.trim())?.[1]
  return option ? cleanMarkdownLabel(option).slice(0, 80) || null : null
}

/**
 * Some smaller/free models ignore the tool envelope and print otherwise valid
 * selectable questions as Markdown. In the dedicated new-book workflow only,
 * recover that bounded shape so prose is never executed as a general tool call.
 */
export interface RecoveredNewBookQuestions {
  context?: string
  questions: AgentQuestion[]
}

export function recoverNewBookPlainTextQuestions(value: string): RecoveredNewBookQuestions {
  const candidates: Array<{ options: string[]; question: string }> = []
  const lines = value.split(LINE_BREAK_PATTERN)
  let current: { options: string[]; question: string } | null = null
  let firstQuestionLine = -1

  const flushCurrent = () => {
    if (current && current.options.length >= 2) {
      candidates.push(current)
    }
    current = null
  }

  for (const [lineIndex, line] of lines.entries()) {
    const question = questionFromLine(line)
    if (question) {
      flushCurrent()
      if (firstQuestionLine < 0) {
        firstQuestionLine = lineIndex
      }
      current = { question: question.slice(0, 160), options: [] }
      continue
    }
    if (!current) {
      continue
    }
    const option = optionFromLine(line)
    if (option && current.options.length < MAX_PLAIN_TEXT_OPTIONS) {
      current.options.push(option)
    }
  }
  flushCurrent()

  const questions = candidates.slice(0, MAX_PLAIN_TEXT_QUESTIONS).map((candidate, index) => ({
    id: `new_book_question_${index + 1}`,
    question: candidate.question,
    options: candidate.options.map((option) => ({ label: option, value: option })),
  }))
  const context =
    questions.length > 0 && firstQuestionLine > 0
      ? lines.slice(0, firstQuestionLine).join("\n").trim().slice(0, MAX_QUESTION_CONTEXT_CHARS)
      : ""
  return { questions, ...(context ? { context } : {}) }
}

export function parseNewBookPlainTextQuestions(value: string): AgentQuestion[] {
  return recoverNewBookPlainTextQuestions(value).questions
}

export function repairNewBookQuestionPresentation(
  call: ProjectAgentToolCall,
  questions: AgentQuestion[],
  context?: string | null
): RecoveredNewBookQuestions {
  if (context || call.name !== "ask_user") {
    return { questions, ...(context ? { context } : {}) }
  }
  const confirmationIndex = questions.findIndex((question) => {
    const optionText = question.options.flatMap((option) => [option.label, option.value]).join(" ")
    return (
      question.id === "new_book_final_confirmation" ||
      (FINAL_CONFIRMATION_OPTION_PATTERN.test(optionText) &&
        REVISION_OPTION_PATTERN.test(optionText))
    )
  })
  if (confirmationIndex < 0) {
    return { questions }
  }
  const rawQuestions = Array.isArray(call.arguments.questions) ? call.arguments.questions : []
  const rawQuestion = rawQuestions[confirmationIndex]
  const source =
    rawQuestion && typeof rawQuestion === "object"
      ? (rawQuestion as Record<string, unknown>)
      : undefined
  const longPrompt = typeof source?.question === "string" ? source.question.trim() : ""
  if (longPrompt.length <= 160) {
    return { questions }
  }
  return {
    context: longPrompt.slice(0, MAX_QUESTION_CONTEXT_CHARS),
    questions: questions.map((question, index) =>
      index === confirmationIndex
        ? { ...question, question: FINAL_CONFIRMATION_QUESTION }
        : question
    ),
  }
}

export function newBookWorkflowInstructions(): string {
  return `

## 新书启航：分阶段创作向导
本会话由作者主动进入“新书启航”。这是专门的创作访谈，不适用普通任务中“能推断就不提问”的限制；你必须通过有计划的分阶段提问，帮助作者把模糊灵感完善成可长期连载的小说底盘。

执行要求：
- 先检查历史消息中作者已经确认的答案，绝不重复询问；作者已经主动给出的设定直接采用。
- 每一轮只推进一个清晰阶段，必须用 ask_user 集中给出 1–3 个问题。每题提供 2–4 个结合前序答案定制的互斥选项，其中可以包含“你帮我定”；界面另有自定义输入，不要用“其他”占据选项。
- 需要作者回答时，整条模型回复只能是 ask_user 工具调用；严禁把问题和选项写成 Markdown 正文、编号列表或“请回答以下问题”。只有 ask_user 才能生成可点选的提问卡片。
- 必须逐层推进，不得在第一轮就一次问完，也不得跳过访谈直接生成空泛模板。
- 推荐阶段依次为：①暂定书名与题材；②核心卖点、目标读者与篇幅节奏；③主角身份、开局处境、核心欲望与缺陷；④世界形态、力量体系、金手指及其代价；⑤主要势力、核心矛盾与长期主线；⑥感情线、叙事视角、文风和明确避雷项。
- 阶段可随题材调整或合并；信息足够时不要为了凑轮数继续问。通常用 3–5 轮完成访谈。
- 信息足够后，用一次 ask_user 同时展示完整“开书方案”并提出最终确认：完整方案必须放在 arguments.context，不得塞入 question；question 只写“这套开书方案是否确认并初始化？”，id 必须是 new_book_final_confirmation，选项至少包含“确认并初始化”“需要修改”“暂不写入”。context 中的方案至少包含：作品定位与一句话卖点、世界规则和边界、力量/成长体系、主角弧光、关键角色与势力、核心冲突、长线主线、第一卷推进、开篇钩子、节奏与文风。
- 在作者选择“确认并初始化”以前，不得调用 file_write；如果作者选择“需要修改”，只追问或修改被指出的部分，再次展示修订方案。
- 作者确认后，不得二次询问写入许可。一次并行读取 小说资料/世界观.md、小说资料/人物库.md、小说资料/章节摘要.md（不存在时直接进入写入），随后在同一工具块中分别写入三份完整资料：世界观包含规则、力量体系、势力和冲突边界；人物库包含主角与关键角色的完整档案和关系；章节摘要包含全书主线、分卷方向、第一卷骨架及开篇章节计划。内容必须足以支撑后续长篇写作，不得只写几行概述。
- 写入成功后给出简洁的初始化清单和下一步建议，不要把工具协议、私有思维或占位符写进项目文件。`
}
