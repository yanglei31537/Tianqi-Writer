import type { AiAgentQuestion } from "./api"

export const NEW_BOOK_START_PROMPT =
  "【新书启航】请带我从零开始，通过逐步提问完善这本小说；先从最基础、最影响方向的问题开始。"

export const CONTINUE_WRITING_PROMPT =
  "请先读取当前小说的世界观、人物库、章节摘要和最近正文，判断最合适的下一步，并帮助我继续写作。"

export function formatAgentQuestionAnswers(
  questions: AiAgentQuestion[],
  answers: Record<string, string>
): string {
  const lines = questions.flatMap((question) => {
    const answer = answers[question.id]
    const selectedOption = question.options.find((option) => option.value === answer)
    const readableAnswer = selectedOption?.label ?? answer
    return readableAnswer ? [`- [${question.id}] ${question.question}：${readableAnswer}`] : []
  })
  return [
    "以下是我对上一轮关键设定的确认：",
    ...lines,
    "请沿用原任务和这些选择，从已保存的检查点继续执行；不要重复提问或重新读取相同文件。",
  ].join("\n")
}
