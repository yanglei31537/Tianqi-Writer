import { QueryClient } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { refreshAgentQueries, sendAgentTurn } from "@/lib/agent-task"
import { type AiStreamEvent, aiApi, type BookEdit } from "@/lib/api/ai"

const projectId = "book-edits"
const request = { projectId, message: "改一下资料名", autoSkills: false }
const edit: BookEdit = {
  id: "action",
  tool: "workspace_rename",
  label: "修改资料名",
  before: "草案",
  after: "计划",
  saved: true,
  canUndo: true,
  target: { kind: "document", id: "notes" },
}
const receipt = { messageId: "reply", edits: [edit] }
const frame = (type: string, value: object) => `event: ${type}\ndata: ${JSON.stringify(value)}\n\n`
function respond(body: string) {
  const mock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(body)))
  vi.stubGlobal("fetch", mock)
  return mock
}

afterEach(() => vi.unstubAllGlobals())

describe("书内修改与后台刷新", () => {
  it("保存技能后会刷新各处的技能目录，不会把技能当正文或资料刷新", async () => {
    const client = new QueryClient()
    const library = ["agent-skills", projectId, "library"]
    const chapter = ["chapter-content", projectId, "one"]
    const doc = ["project-document", projectId, "notes"]
    for (const key of [library, chapter, doc]) {
      client.setQueryData(key, "原有内容")
    }
    await refreshAgentQueries(
      client,
      projectId,
      null,
      [],
      [{ ...edit, tool: "skill_save", target: undefined }]
    )
    expect(client.getQueryState(library)?.isInvalidated).toBe(true)
    expect(client.getQueryState(chapter)?.isInvalidated).toBe(false)
    expect(client.getQueryState(doc)?.isInvalidated).toBe(false)
  })

  it("接收流中和结束时的修改记录，明确传递关闭自动技能的选择", async () => {
    const mock = respond(
      frame("changes", receipt) + frame("done", { ...receipt, message: "已保存" })
    )
    const events: AiStreamEvent[] = []
    await aiApi.streamChat(request, (event) => events.push(event))
    expect(events).toMatchObject([
      { type: "changes", ...receipt },
      { type: "done", ...receipt },
    ])
    expect(JSON.parse(String(mock.mock.calls[0][1].body))).toEqual(request)
  })

  it("错误事件仅带修改记录时也能同步已提交的文件，未采用的提案不触发正文刷新", async () => {
    const client = new QueryClient()
    const doc = ["project-document", projectId, "notes"]
    const chapter = ["chapter-content", projectId, "one"]
    client.setQueryData(doc, "资料")
    client.setQueryData(chapter, "正文")
    respond(
      frame("session", { sessionId: "chat" }) +
        frame("error", {
          messageId: "reply",
          edits: [
            edit,
            { ...edit, id: "later", saved: false, target: { kind: "chapter", id: "one" } },
          ],
          error: "已中断",
        })
    )
    await sendAgentTurn({
      client,
      request,
      history: [],
      fromComposer: true,
      onLegacyChanges: vi.fn(),
    })
    expect(client.getQueryState(doc)?.isInvalidated).toBe(true)
    expect(client.getQueryState(chapter)?.isInvalidated).toBe(false)
  })

  it("同步书架、当前作品资料、设定和画布，保留无关章节及其他作品的缓存", async () => {
    const client = new QueryClient()
    const update = [
      ["ai-chat-messages", "chat"],
      ["projects"],
      ["project", projectId],
      ["chapters", projectId],
      ["materials", projectId],
      ["project-documents", projectId],
      ["agent-context-files", projectId],
      ["codex", "characters", projectId],
      ["codex", "plot", projectId],
      ["plot", projectId],
      ["story-facts", projectId],
      ["graph-connections", projectId],
      ["graph-nodes", projectId],
      ["chapter-content", projectId, "one"],
      ["chapter-content", projectId, "shifted"],
      ["project-document", projectId, "notes"],
    ]
    const keep = [
      ["chapter-content", projectId, "two"],
      ["chapter-content", "other", "shifted"],
      ["chapter-content", projectId, edit.id],
      ["project-document", projectId, "other"],
      ["project", "other"],
      ["codex", "characters", "other"],
      ["materials", "other"],
    ]
    for (const key of [...update, ...keep]) {
      client.setQueryData(key, "原有内容")
    }
    await refreshAgentQueries(
      client,
      projectId,
      "chat",
      [],
      [
        edit,
        {
          ...edit,
          tool: "chapter_reorder",
          id: "move",
          target: { kind: "chapter", id: "one" },
          affectedChapterIds: ["one", "shifted", "not-in-cache"],
        },
      ]
    )
    for (const key of update) {
      expect(client.getQueryState(key)?.isInvalidated, key.join("/")).toBe(true)
    }
    for (const key of keep) {
      expect(client.getQueryState(key)?.isInvalidated, key.join("/")).toBe(false)
    }
  })
})
