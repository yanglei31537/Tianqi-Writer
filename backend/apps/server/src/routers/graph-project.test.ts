import { eq } from "drizzle-orm"
import { beforeAll, expect, it, vi } from "vitest"
import { graphConnection, graphNode, project, textBlock } from "../db/schema"
import { getLocalIdentity } from "../lib/local-user"
import { applyMigrations, testDb } from "../test/test-db"
import graph from "./graph"

vi.mock("../db", async () => ({ db: (await import("../test/test-db")).testDb }))
const complete = vi.hoisted(() => vi.fn())
vi.mock("./ai", () => ({
  runCompletionForUser: complete,
  isCompletionFailure: (result: object) => "status" in result,
}))

const first = "fictional-sea"
const second = "fictional-sky"

beforeAll(async () => {
  await applyMigrations()
  const owner = await getLocalIdentity()
  const now = new Date()
  await testDb.insert(project).values(
    [first, second].map((id) => ({
      id,
      title: id,
      ownerId: owner.user.id,
      organizationId: owner.activeOrganization.id,
      createdAt: now,
      updatedAt: now,
    }))
  )
})

function request(pid: string, path: string, method = "GET", body?: object) {
  return graph.request(`/projects/${pid}/graph/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  })
}

async function create(pid: string, path: string, data: object) {
  const result = await request(pid, path, "POST", data)
  expect(result.status).toBe(201)
  return ((await result.json()) as { id: string }).id
}

function node(pid: string, title: string, metadata?: object) {
  return create(pid, "nodes", {
    nodeType: "story_element",
    subType: "chapter",
    title,
    metadata: JSON.stringify(metadata),
  })
}

function edge(sourceNodeId: string, targetNodeId: string) {
  return { sourceNodeId, targetNodeId, connectionType: "reference" }
}

it("scopes edits and cascading node deletion to the selected project", async () => {
  const left = await node(first, "码头")
  const right = await node(first, "航标")
  const path = `nodes/${left}`
  const block = await create(first, `${path}/text-blocks`, {
    storyNodeId: left,
    content: "high tide",
  })
  const outbound = await create(first, "connections", edge(left, right))
  const inbound = await create(first, "connections", edge(right, left))
  const position = { positionX: 12, positionY: 3 }
  expect((await request(second, path, "PUT", { title: "别处" })).status).toBe(404)
  expect((await request(second, `${path}/position`, "PUT", position)).status).toBe(404)
  expect((await request(second, path, "DELETE")).status).toBe(404)
  const findNode = () => testDb.select().from(graphNode).where(eq(graphNode.id, left)).get()
  const findBlock = () => testDb.select().from(textBlock).where(eq(textBlock.id, block)).get()
  const findEdge = (id: string) =>
    testDb.select().from(graphConnection).where(eq(graphConnection.id, id)).get()
  expect(await findNode()).toMatchObject({ title: "码头", positionX: 0, wordCount: 2 })
  expect(await findBlock()).toBeDefined()
  expect(await findEdge(inbound)).toBeDefined()
  expect(await findEdge(outbound)).toBeDefined()
  expect((await request(first, `${path}/position`, "PUT", position)).status).toBe(200)
  expect((await request(first, path, "PUT", { title: "新码头" })).status).toBe(200)
  expect(await findNode()).toMatchObject({ ...position, title: "新码头" })
  expect((await request(first, path, "DELETE")).status).toBe(200)
  expect(await findNode()).toBeUndefined()
  expect(await findBlock()).toBeUndefined()
  expect(await findEdge(inbound)).toBeUndefined()
  expect(await findEdge(outbound)).toBeUndefined()
  expect(await testDb.select().from(graphNode).where(eq(graphNode.id, right)).get()).toBeDefined()
})

it("keeps text blocks bound to their project and the exact node, including word counts", async () => {
  const id = await node(first, "河畔")
  const other = await node(first, "河湾")
  const path = `nodes/${id}/text-blocks`
  const data = { storyNodeId: id, content: "quiet river" }
  expect((await request(second, path, "GET")).status).toBe(404)
  expect((await request(second, path, "POST", data)).status).toBe(404)
  expect((await request(first, path, "POST", { ...data, storyNodeId: other })).status).toBe(400)
  const block = await create(first, path, data)
  const item = `${path}/${block}`
  for (const method of ["PUT", "DELETE"]) {
    const body = method === "PUT" ? { content: "elsewhere" } : undefined
    expect((await request(second, item, method, body)).status).toBe(404)
    expect((await request(first, `nodes/${other}/text-blocks/${block}`, method, body)).status).toBe(
      404
    )
  }
  expect(await (await request(first, path)).json()).toMatchObject({
    textBlocks: [{ content: "quiet river" }],
  })
  expect(
    await (await request(first, item, "PUT", { content: "the quiet river" })).json()
  ).toMatchObject({ wordCount: 3 })
  expect(await (await request(first, item, "PUT", { orderIndex: 2 })).json()).toMatchObject({
    wordCount: 3,
  })
  expect(
    await (await request(first, item, "PUT", { content: "潮水退去，灯亮了。 Lighthouse" })).json()
  ).toMatchObject({ wordCount: 8 })
  expect((await request(first, item, "DELETE")).status).toBe(200)
  expect(await testDb.select().from(graphNode).where(eq(graphNode.id, id)).get()).toMatchObject({
    wordCount: 0,
  })
})

it("requires both endpoints and the connection to belong to the active project", async () => {
  const a = await node(second, "白云")
  const b = await node(second, "雨滴")
  const c = await node(first, "海浪")
  for (const data of [edge(a, c), edge(c, b)]) {
    expect((await request(second, "connections", "POST", data)).status).toBe(404)
  }
  const id = await create(second, "connections", edge(a, b))
  expect((await request(first, `connections/${id}`, "DELETE")).status).toBe(404)
  expect(await (await request(second, "connections")).json()).toMatchObject({
    connections: [{ id }],
  })
  expect((await request(second, `connections/${id}`, "DELETE")).status).toBe(200)
  expect(await (await request(second, "connections")).json()).toEqual({ connections: [] })
})

it("ignores stale project references in imported chapter and parent metadata", async () => {
  const sky = await node(second, "虚构的云城")
  const promote = async (pid: string, id: string) =>
    (await (await request(pid, `nodes/${id}/promote`, "POST", {})).json()) as {
      chapterId: string
      alreadyPromoted: boolean
    }
  const original = await promote(second, sky)
  const sea = await node(first, "潮汐", {
    parentNodeId: sky,
    promotedChapterId: original.chapterId,
  })
  const created = await promote(first, sea)
  expect(created.alreadyPromoted).toBe(false)
  expect(created.chapterId).not.toBe(original.chapterId)
  expect(await promote(first, sea)).toMatchObject({
    chapterId: created.chapterId,
    alreadyPromoted: true,
  })
  complete.mockResolvedValueOnce({
    message: JSON.stringify([
      { title: "潮涨", description: "海面升高" },
      { title: "潮落", description: "海面下降" },
    ]),
    provider: "stub",
    model: "stub",
  })
  expect((await request(first, `nodes/${sea}/expand`, "POST", {})).status).toBe(200)
  expect(complete.mock.lastCall?.[0].messages[0].content).not.toContain("虚构的云城")
})

it("limits imported graph connections and draft context to the active project", async () => {
  const target = await node(first, "山泉")
  const source = await node(first, "春雨")
  const unrelated = await node(second, "虚构的另一条河")
  const now = new Date()
  await testDb.insert(graphConnection).values(
    [source, unrelated].map((sourceNodeId) => ({
      id: crypto.randomUUID(),
      projectId: first,
      sourceNodeId,
      targetNodeId: target,
      connectionType: "story_flow" as const,
      createdAt: now,
      updatedAt: now,
    }))
  )
  const listed = (await (await request(first, "connections")).json()) as {
    connections: { sourceNodeId: string; targetNodeId: string }[]
  }
  expect(listed.connections.filter((row) => row.targetNodeId === target)).toMatchObject([
    { sourceNodeId: source },
  ])
  complete.mockResolvedValueOnce({ message: "泉水流过山岩。", provider: "stub", model: "stub" })
  expect((await request(first, `nodes/${target}/generate`, "POST", {})).status).toBe(200)
  const prompt = complete.mock.lastCall?.[0].messages[0].content
  expect(prompt).toContain("春雨")
  expect(prompt).not.toContain("虚构的另一条河")
})
