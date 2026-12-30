import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { chapter, contentRevision, project, projectDocument } from "../db/schema"
import { applyMigrations, testDb } from "../test/test-db"
import { getLocalIdentity } from "./local-user"
import { executeProjectAgentTool } from "./project-agent-tools"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))

const path = "章节内容/序幕.md"
const draft =
  "```markdown\r\n# **序幕**\r\n## 码头\r\n　　“**开船**吗？”\r\n“等一等。”\r\n  \r\n<灯> & 雾\r\n```"
const expected =
  "<h3>码头</h3><p>“<strong>开船</strong>吗？”</p><p>“等一等。”</p><p>&lt;灯&gt; &amp; 雾</p>"
let projectId: string

beforeAll(applyMigrations)
beforeEach(async () => {
  const { user, activeOrganization } = await getLocalIdentity()
  projectId = crypto.randomUUID()
  await testDb.insert(project).values({
    id: projectId,
    title: "章节格式测试",
    ownerId: user.id,
    organizationId: activeOrganization.id,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
})

function write(content: string, mode = "create", review = false, target = path) {
  return executeProjectAgentTool({
    projectId,
    call: { name: "file_write", arguments: { path: target, content, mode } },
    writeMode: review ? "review" : "auto",
    searchConfig: {},
  })
}
function stored(id: string) {
  return testDb.select().from(chapter).where(eq(chapter.id, id)).get()
}

describe("章节格式", () => {
  it("预览保留提议原文，按同一提议写入独立段落和安全的行内加粗", async () => {
    const review = await write(draft, "create", true)
    expect(review.proposal?.content).toBe(draft)
    const created = await write(review.proposal?.content ?? "")
    expect((await stored(created.mutation?.id ?? ""))?.content).toBe(expected)
  })

  it("续写仅处理新段，写入前的格式和历史均不变", async () => {
    const created = await write("旧稿")
    const id = created.mutation?.id ?? ""
    const previous = '<p style="text-align: right;"><em>原文</em><br>**字面内容**</p>'
    await testDb.update(chapter).set({ content: previous }).where(eq(chapter.id, id))
    const result = await write(draft, "append")
    const revision = await testDb
      .select()
      .from(contentRevision)
      .where(eq(contentRevision.id, result.mutation?.revisionId ?? ""))
      .get()
    expect(revision?.content).toBe(previous)
    expect((await stored(id))?.content).toBe(previous + expected)
  })

  it("识别加粗或围栏包装的重复续写，空围栏不可覆盖原稿", async () => {
    const previous = "夜里的风从西边一阵一阵地吹过来，船上的最后一盏油灯也熄灭了。"
    const created = await write(previous)
    expect((await write(`**${previous}**\n天亮了。`, "append")).error).toBe(true)
    expect((await write("```md\n  \n```", "overwrite")).error).toBe(true)
    expect((await stored(created.mutation?.id ?? ""))?.content).toBe(`<p>${previous}</p>`)
  })

  it("资料保留完整 Markdown 和原有换行", async () => {
    const result = await write(draft, "create", false, "小说资料/纪事.md")
    const row = await testDb
      .select()
      .from(projectDocument)
      .where(eq(projectDocument.id, result.mutation?.id ?? ""))
      .get()
    expect(row?.content).toBe(draft)
  })
})
