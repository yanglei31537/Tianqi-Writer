import { and, desc, eq, isNotNull, or } from "drizzle-orm"
import { db } from "../db"
import {
  chapter,
  character,
  location,
  lore,
  plotPoint,
  project,
  storyFact,
  work,
} from "../db/schema"
import { activeProjectScope } from "./project-access"
import { retrieveLongTextContext } from "./story-chunks"
import { retrieveStoryContext, type StoryContextDocument } from "./story-context"

export function composeChapter(organizationId: string, projectId: string, chapterId: string) {
  return db
    .select({ workId: work.id, title: chapter.title, projectTitle: project.title })
    .from(chapter)
    .innerJoin(work, eq(chapter.workId, work.id))
    .innerJoin(project, eq(work.projectId, project.id))
    .where(and(eq(chapter.id, chapterId), activeProjectScope(projectId, organizationId)))
    .get()
}

export function composeBeat(projectId: string, workId: string, chapterId: string, beatId: string) {
  return db
    .select({ title: plotPoint.title, description: plotPoint.description })
    .from(plotPoint)
    .where(
      and(
        eq(plotPoint.id, beatId),
        eq(plotPoint.chapterId, chapterId),
        or(eq(plotPoint.projectId, projectId), eq(plotPoint.workId, workId))
      )
    )
    .get()
}

// Use only story material. The chat prompt also contains skills, agent tool instructions
// and a project-wide file listing, none of which belongs in an inline suggestion.
async function storyMaterials(projectId: string, workId: string, query: string) {
  const entities = (table: typeof character | typeof location | typeof lore) =>
    db
      .select({ id: table.id, title: table.name, content: table.description })
      .from(table)
      .where(or(eq(table.projectId, projectId), eq(table.workId, workId)))

  const [people, places, rules, facts, summaries] = await Promise.all([
    entities(character),
    entities(location),
    entities(lore),
    db
      .select({ id: storyFact.id, title: storyFact.subject, content: storyFact.content })
      .from(storyFact)
      .where(and(eq(storyFact.projectId, projectId), eq(storyFact.status, "active")))
      .orderBy(desc(storyFact.updatedAt)),
    db
      .select({ id: chapter.id, title: chapter.title, content: chapter.summary })
      .from(chapter)
      .where(and(eq(chapter.workId, workId), isNotNull(chapter.summary))),
  ])

  interface Material {
    content: string | null
    id: string
    title: string
  }
  const asDocuments = (rows: Material[], category: StoryContextDocument["category"]) =>
    rows.map(({ id, title, content }) => ({
      id,
      title,
      content: content?.slice(0, 1600) ?? "",
      category,
    }))
  return retrieveStoryContext(
    [
      ...asDocuments(people, "character"),
      ...asDocuments(places, "location"),
      ...asDocuments(rules, "lore"),
      ...asDocuments(facts, "memory"),
      ...asDocuments(summaries, "chapter"),
    ],
    query,
    8
  )
}

const kinds = {
  character: "character",
  location: "location",
  lore: "lore",
  memory: "fact",
  chapter: "chapter_summary",
} as const

export async function composeContext(
  projectId: string,
  workId: string,
  chapterId: string,
  query: string
) {
  const [documents, passages] = await Promise.all([
    storyMaterials(projectId, workId, query),
    retrieveLongTextContext(projectId, query, 4),
  ])
  // The caller supplies the live editor buffer. Don't mix in older indexed text from that chapter.
  return [
    ...documents.flatMap(({ id, title, content, category }) =>
      category === "plot"
        ? []
        : [{ id, title, kind: kinds[category], content: content.slice(0, 700) }]
    ),
    ...passages
      .filter((item) => item.sourceType !== "chapter" || item.sourceId !== chapterId)
      .slice(0, 3)
      .map((item) => ({
        id: item.id,
        title: item.sourceTitle,
        kind: "passage" as const,
        content: item.content.slice(0, 800),
      })),
  ]
}
