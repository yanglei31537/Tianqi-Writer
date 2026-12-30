import { and, eq } from "drizzle-orm"
import { z } from "zod"
import { db } from "../db"
import { aiChatMessage, contentRevision } from "../db/schema"
import { receiptUpdate } from "./agent-commit"
import {
  type AgentMessageMetadata,
  parseStoredAgentMetadata,
  rememberChange,
} from "./agent-journal"
import {
  type AgentLibrary,
  openLibrary,
  readCurrent,
  requireEntry,
  ToolProblem,
} from "./agent-library"
import { commitBookChange } from "./book-change"
import { writeWithRevision } from "./content-revisions"
import type { ProjectAgentToolCall } from "./project-agent-protocol"
import { executeProjectAgentTool, serializeBook, syncAgentIndex } from "./project-agent-tools"

export const changeDecision = z.strictObject({
  action: z.enum(["adopt", "dismiss", "undo"]),
  kind: z.enum(["proposal", "addition", "mutation", "edit"]),
  index: z.number().int().min(0).max(500),
})
type Decision = z.infer<typeof changeDecision>
function conflict(): never {
  throw new ToolProblem("原稿已有更新，未覆盖新内容。请核对原稿再操作。")
}
function proposalCall(
  library: AgentLibrary,
  state: AgentMessageMetadata,
  index: number
): ProjectAgentToolCall {
  const proposal = state.proposals[index]
  if (proposal.id) {
    const file = requireEntry(library, proposal.id)
    if (file.kind !== proposal.kind || file.updatedAt.getTime() !== state.proposalStamps[index]) {
      conflict()
    }
    if (proposal.format) {
      return { name: "file_format", arguments: { ...proposal.format, path: file.id } }
    }
    if (proposal.patch) {
      return { name: "file_patch", arguments: { path: file.id, ...proposal.patch } }
    }
  }
  return {
    name: "file_write",
    arguments: {
      path: proposal.id ?? proposal.path,
      mode: proposal.id ? proposal.mode : "create",
      content: proposal.content,
    },
  }
}
function additionCall(
  library: AgentLibrary,
  state: AgentMessageMetadata,
  index: number
): ProjectAgentToolCall {
  const { chapterId, id, ...item } = state.additions[index]
  if (id) {
    throw new ToolProblem("这项设定已经保存。")
  }
  if (chapterId && requireEntry(library, item.path ?? "").id !== chapterId) {
    conflict()
  }
  return { name: "story_add", arguments: item }
}
async function undo(library: AgentLibrary, state: AgentMessageMetadata, index: number) {
  const mutation = state.mutations[index]
  if (!mutation?.revisionId) {
    throw new ToolProblem("新建的内容没有之前的版本。")
  }
  const entry = requireEntry(library, mutation.id)
  if (
    entry.kind !== mutation.kind ||
    entry.material ||
    entry.updatedAt.getTime() !== state.savedStamps[entry.id]
  ) {
    conflict()
  }
  const current = await readCurrent(library, entry)
  const r = contentRevision
  const snapshot = await db
    .select({ content: r.content })
    .from(r)
    .where(
      and(
        eq(r.projectId, library.projectId),
        eq(r.targetType, entry.kind),
        eq(r.targetId, entry.id),
        eq(r.id, mutation.revisionId)
      )
    )
    .get()
  if (!snapshot) {
    throw new ToolProblem("未找到本次写入对应的版本。")
  }
  const result = await writeWithRevision({
    projectId: library.projectId,
    targetType: entry.kind,
    current,
    reason: "restore",
    content: snapshot.content,
    receipt: () => library.saveReceipt?.({ label: "已撤销", mutation }, []),
  })
  if (!result.ok) {
    throw new ToolProblem(result.problem.error)
  }
  await syncAgentIndex(library, entry, snapshot.content)
  return mutation
}
function check(state: AgentMessageMetadata, item: Decision) {
  const key = `${item.kind}-${item.index}`
  if (!state.decisions || state.decisions[key]) {
    throw new ToolProblem("这条修改已处理或已失效。")
  }
  if (item.kind === "mutation") {
    if (item.action !== "undo" || !state.mutations[item.index]) {
      throw new ToolProblem("请选择要撤销的修改。")
    }
  } else {
    const pending =
      item.kind === "proposal" ? state.proposals[item.index] : state.additions[item.index]
    if (!pending || item.action === "undo" || (item.kind === "addition" && pending.id)) {
      throw new ToolProblem("请选择待采用内容。")
    }
  }
  return key
}
async function reviewBookEdit(
  projectId: string,
  messageId: string,
  choice: Decision,
  state: AgentMessageMetadata,
  userId: string,
  assistant: ReturnType<typeof and>
) {
  const key = `edit-${choice.index}`
  const original = state.edits?.[choice.index]
  const undoEdit = choice.action === "undo"
  const decision = state.decisions?.[key]
  if (
    !(original && state.edits && state.decisions) ||
    decision === "undone" ||
    decision === "dismissed" ||
    (undoEdit ? !(original.saved && original.canUndo) : !!decision || original.saved)
  ) {
    throw new ToolProblem("这条修改已处理或不支持该操作。")
  }
  if (choice.action === "dismiss") {
    state.decisions[key] = "dismissed"
    await db
      .update(aiChatMessage)
      .set({ metadata: JSON.stringify(state) })
      .where(assistant)
  } else {
    state.edits[choice.index] = { ...original, saved: true }
    state.decisions[key] = undoEdit ? "undone" : "accepted"
    await serializeBook(projectId, async () => {
      const current = await openLibrary(projectId)
      current.userId = userId
      await commitBookChange(current, original, undoEdit, receiptUpdate(messageId, state))
    })
  }
  return { messageId, mutation: undefined, metadata: state }
}
// The browser may choose a recorded action but cannot submit replacement
// content, a revision ID or a new target in the decision request.
export async function reviewChange(
  projectId: string,
  sessionId: string,
  messageId: string,
  choice: Decision,
  userId: string
) {
  const assistant = and(
    eq(aiChatMessage.id, messageId),
    eq(aiChatMessage.sessionId, sessionId),
    eq(aiChatMessage.role, "assistant")
  )
  const row = await db
    .select({ metadata: aiChatMessage.metadata })
    .from(aiChatMessage)
    .where(assistant)
    .get()
  const state = parseStoredAgentMetadata(row?.metadata ?? null)
  if (!state) {
    return null
  }
  if (choice.kind === "edit") {
    return await reviewBookEdit(projectId, messageId, choice, state, userId, assistant)
  }
  const key = check(state, choice)
  const library = await openLibrary(projectId)
  let mutation: AgentMessageMetadata["mutations"][number] | undefined
  library.saveReceipt = (effect) => {
    if (choice.action === "undo") {
      state.decisions[key] = "undone"
    } else {
      if (effect.addition) {
        state.additions[choice.index] = effect.addition
      }
      if (effect.mutation) {
        markAdopted(state, choice.index, effect.mutation, effect.stamp)
      }
      state.decisions[key] = "accepted"
    }
    return receiptUpdate(messageId, state)
  }
  if (choice.action === "undo") {
    mutation = await serializeBook(projectId, () => undo(library, state, choice.index))
    state.decisions[key] = "undone"
  } else if (choice.action === "dismiss") {
    state.decisions[key] = "dismissed"
  } else {
    const call =
      choice.kind === "proposal"
        ? proposalCall(library, state, choice.index)
        : additionCall(library, state, choice.index)
    const result = await executeProjectAgentTool({
      call,
      projectId,
      library,
      writeMode: "auto",
      searchConfig: {},
    })
    if (result.error || result.duplicate) {
      throw new ToolProblem(result.content)
    }
    mutation = result.mutation
  }
  if (choice.action === "dismiss") {
    await db
      .update(aiChatMessage)
      .set({ metadata: JSON.stringify(state) })
      .where(assistant)
  }
  return { messageId, mutation, metadata: state }
}

function markAdopted(
  state: AgentMessageMetadata,
  source: number,
  mutation: AgentMessageMetadata["mutations"][number],
  stamp?: number
) {
  const previous = state.mutations.findIndex(
    (item) => item.kind === mutation.kind && item.id === mutation.id
  )
  if (previous >= 0 && state.decisions[`mutation-${previous}`] === "undone") {
    state.mutations[previous] = mutation
    Reflect.deleteProperty(state.decisions, `mutation-${previous}`)
  }
  rememberChange(state, { mutation, stamp })
  const baseline = state.proposalStamps[source]
  for (const [index, proposal] of state.proposals.entries()) {
    if (
      proposal.id === mutation.id &&
      (proposal.patch || proposal.format || proposal.mode === "append") &&
      state.proposalStamps[index] === baseline
    ) {
      state.proposalStamps[index] = stamp ?? null
    }
  }
}
