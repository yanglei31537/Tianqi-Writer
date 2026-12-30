import { and, asc, eq, inArray, isNull, or } from "drizzle-orm"
import { db } from "../db"
import { character, location, lore, sensitiveLexicon, work } from "../db/schema"
import { literalMatcher } from "./editor-text"
import { entityAliases } from "./entity-aliases"
export type Kind = "character" | "location" | "lore"
interface Entry {
  aliases: string[]
  entityId: string
  entityType: Kind
  name: string
  workId: string | null
}
export async function entries(projectId: string) {
  const workIds = db.select({ id: work.id }).from(work).where(eq(work.projectId, projectId))
  const result: Entry[] = []
  for (const [entityType, t] of [
    ["character", character],
    ["location", location],
    ["lore", lore],
  ] as const) {
    const rows = await db
      .select({
        id: t.id,
        name: t.name,
        aliases: t.aliases,
        metadata: t.metadata,
        workId: t.workId,
      })
      .from(t)
      .where(
        or(
          and(eq(t.projectId, projectId), isNull(t.workId)),
          and(isNull(t.projectId), inArray(t.workId, workIds))
        )
      )
      .orderBy(asc(t.id))
    for (const row of rows) {
      result.push({
        entityType,
        entityId: row.id,
        name: row.name,
        aliases: entityAliases(row),
        workId: row.workId,
      })
    }
  }
  return result
}

export function matchWork(all: Entry[], workId: string) {
  const visible = all.filter((t) => t.workId === null || t.workId === workId)
  // Prefer an exact name to an alias, including when a shorter alias overlaps a longer name.
  return literalMatcher([
    ...visible.map((t) => [t.name.trim(), t] as const),
    ...visible.flatMap((t) => t.aliases.map((alias) => [alias, t] as const)),
  ])
}

const basic = [
  "网络赌博",
  "赌博网站",
  "代开发票",
  "出售假证",
  "贩卖人口",
  "非法集资",
  "贩卖毒品",
  "出售枪支",
  "买卖个人信息",
  "刷单返利",
  "色情网站",
  "裸聊勒索",
  "恐怖袭击",
  "恶意造谣",
  "有偿删帖",
  "高利贷",
]
export async function settings(userId: string) {
  const row = await db
    .select({ builtinEnabled: sensitiveLexicon.builtinEnabled, words: sensitiveLexicon.words })
    .from(sensitiveLexicon)
    .where(eq(sensitiveLexicon.userId, userId))
    .get()
  return row ?? { builtinEnabled: true, words: [] }
}

export async function wordMatcher(userId: string) {
  const { builtinEnabled, words } = await settings(userId)
  const list = [...words, ...(builtinEnabled ? basic : [])]
  return literalMatcher(list.map((word) => [word, word] as const))
}
