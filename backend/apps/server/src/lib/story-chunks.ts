import { and, desc, eq, or, sql } from "drizzle-orm"
import type { BatchItem } from "drizzle-orm/batch"
import { sqliteTable, text as textColumn } from "drizzle-orm/sqlite-core"
import { db } from "../db"
import { storyChunk } from "../db/schema"

const HTML_TAG_PATTERN = /<[^>]*>/g
const HTML_BREAK_PATTERN = /<br\s*\/?\s*>/gi
const HTML_PARAGRAPH_END_PATTERN = /<\/p>/gi
const MULTI_SPACE_PATTERN = /[\t ]+/g
const MANY_BREAKS_PATTERN = /\n{3,}/g
const PARAGRAPH_BREAK_PATTERN = /\n{2,}/
const QUERY_SEPARATOR_PATTERN = /[\s，。！？；：、,.!?;:()（）【】“”"'《》<>—-]+/
const CJK_PATTERN = /[\u3400-\u9fff]/
const CHUNK_TARGET_CHARS = 1600
const CHUNK_OVERLAP_CHARS = 220
const MAX_RETRIEVED_CHARS = 22_000
const MAX_LITERAL_TERM_CHARS = 24

export interface LongTextMatch {
  content: string
  id: string
  sourceId: string
  sourceTitle: string
  sourceType: "chapter" | "document"
}

export function normalizeStoryText(value: string): string {
  return value
    .replace(HTML_BREAK_PATTERN, "\n")
    .replace(HTML_PARAGRAPH_END_PATTERN, "\n\n")
    .replace(HTML_TAG_PATTERN, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(MULTI_SPACE_PATTERN, " ")
    .replace(MANY_BREAKS_PATTERN, "\n\n")
    .trim()
}

function splitOversizedParagraph(paragraph: string, targetChars: number): string[] {
  const chunks: string[] = []
  const step = Math.max(1, targetChars - CHUNK_OVERLAP_CHARS)
  for (let start = 0; start < paragraph.length; start += step) {
    chunks.push(paragraph.slice(start, start + targetChars))
  }
  return chunks
}

function appendChunk(chunks: string[], value: string): string {
  const normalized = value.trim()
  if (normalized) {
    chunks.push(normalized)
  }
  return normalized.slice(-CHUNK_OVERLAP_CHARS)
}

export function chunkLongText(value: string, targetChars = CHUNK_TARGET_CHARS): string[] {
  const text = normalizeStoryText(value)
  if (!text) {
    return []
  }
  const paragraphs = text.split(PARAGRAPH_BREAK_PATTERN).filter(Boolean)
  const chunks: string[] = []
  let current = ""

  for (const paragraph of paragraphs) {
    if (paragraph.length > targetChars * 1.5) {
      current = appendChunk(chunks, current)
      chunks.push(...splitOversizedParagraph(paragraph, targetChars))
      current = paragraph.slice(-CHUNK_OVERLAP_CHARS)
      continue
    }

    const next = current ? `${current}\n\n${paragraph}` : paragraph
    if (next.length <= targetChars || !current.trim()) {
      current = next
      continue
    }
    current = appendChunk(chunks, current)
    current = current ? `${current}\n\n${paragraph}` : paragraph
  }

  const finalChunk = current.trim()
  if (finalChunk && !chunks.at(-1)?.endsWith(finalChunk)) {
    chunks.push(finalChunk)
  }
  return chunks
}

function fingerprint(value: string): string {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33 + value.charCodeAt(index)) % 2_147_483_647
  }
  return hash.toString(36)
}

interface StoryChunkOptions {
  content: string
  projectId: string
  sourceId: string
  sourceOrder?: number
  sourceTitle: string
  sourceType: "chapter" | "document"
}

// Mapping for the existing FTS5 virtual table. Drizzle's D1 batch driver needs
// a prepared statement for bound parameters, which raw db.run() does not supply.
const storyChunkFts = sqliteTable("story_chunk_fts", {
  chunkId: textColumn("chunk_id"),
  projectId: textColumn("project_id"),
  sourceType: textColumn("source_type"),
  sourceId: textColumn("source_id"),
  sourceTitle: textColumn("source_title"),
  content: textColumn("content"),
})

// Eleven bindings per row, at most 100 bindings per statement on D1.
const CHUNKS_PER_INSERT = 9
type ChunkBatch = [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]

function buildChunkBatch(options: StoryChunkOptions) {
  const { projectId, sourceType, sourceId, sourceTitle, sourceOrder = 0 } = options
  const matchesSource = (table: typeof storyChunk | typeof storyChunkFts) =>
    and(
      eq(table.projectId, projectId),
      eq(table.sourceType, sourceType),
      eq(table.sourceId, sourceId)
    )
  const statements: ChunkBatch = [
    db.delete(storyChunkFts).where(matchesSource(storyChunkFts)),
    db.delete(storyChunk).where(matchesSource(storyChunk)),
  ]
  const updatedAt = new Date()
  const rows = chunkLongText(options.content).map((content, chunkIndex) => ({
    id: crypto.randomUUID(),
    projectId,
    sourceType,
    sourceId,
    sourceTitle,
    sourceOrder,
    chunkIndex,
    content,
    charCount: content.length,
    fingerprint: fingerprint(content),
    updatedAt,
  }))
  for (let start = 0; start < rows.length; start += CHUNKS_PER_INSERT) {
    statements.push(db.insert(storyChunk).values(rows.slice(start, start + CHUNKS_PER_INSERT)))
  }
  if (rows.length) {
    statements.push(
      db.insert(storyChunkFts).select(
        db
          .select({
            chunkId: storyChunk.id,
            projectId: storyChunk.projectId,
            sourceType: storyChunk.sourceType,
            sourceId: storyChunk.sourceId,
            sourceTitle: storyChunk.sourceTitle,
            content: storyChunk.content,
          })
          .from(storyChunk)
          .where(matchesSource(storyChunk))
          .orderBy(storyChunk.chunkIndex)
      )
    )
  }
  return { statements, count: rows.length }
}

/** Include both indexes in the caller's transaction alongside the content write. */
export function storyChunkStatements(options: StoryChunkOptions): ChunkBatch {
  return buildChunkBatch(options).statements
}

export async function syncStoryChunks(options: StoryChunkOptions): Promise<number> {
  const { statements, count } = buildChunkBatch(options)
  await db.batch(statements)
  return count
}

export function longTextSearchTerms(query: string): string[] {
  const segments = normalizeStoryText(query)
    .split(QUERY_SEPARATOR_PATTERN)
    .map((item) => item.trim())
    .filter((item) => item.length >= 3)
  const terms = new Set<string>()
  for (const segment of segments) {
    if (CJK_PATTERN.test(segment)) {
      const width = segment.length >= 8 ? 4 : 3
      const step = Math.max(1, Math.floor((segment.length - width) / 4))
      for (let index = 0; index <= segment.length - width; index += step) {
        terms.add(segment.slice(index, index + width))
        if (terms.size >= 18) {
          break
        }
      }
    } else {
      terms.add(segment.slice(0, MAX_LITERAL_TERM_CHARS))
    }
    if (terms.size >= 18) {
      break
    }
  }
  return [...terms]
}

function ftsExpression(query: string): string {
  return longTextSearchTerms(query)
    .map((term) => `"${term.replaceAll('"', '""')}"`)
    .join(" OR ")
}

function literalSearchTerms(query: string): string[] {
  return longTextSearchTerms(query)
    .filter((item) => item.length >= 2 && item.length <= MAX_LITERAL_TERM_CHARS)
    .slice(0, 4)
}

function escapeLikeTerm(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")
}

export async function retrieveLongTextContext(
  projectId: string,
  query: string,
  limit = 18
): Promise<LongTextMatch[]> {
  const expression = ftsExpression(query)
  let rows: LongTextMatch[] = []
  if (expression) {
    try {
      rows = await db.all<LongTextMatch>(sql`
        SELECT
          chunk_id AS id,
          source_id AS sourceId,
          source_type AS sourceType,
          source_title AS sourceTitle,
          content
        FROM story_chunk_fts
        WHERE story_chunk_fts MATCH ${expression} AND project_id = ${projectId}
        ORDER BY bm25(story_chunk_fts)
        LIMIT ${limit}
      `)
    } catch {
      // Older local SQLite builds may not have the trigram tokenizer. The
      // ordered fallback still keeps prompts bounded and favors recent text.
    }
  }
  if (rows.length === 0) {
    const literalTerms = literalSearchTerms(query)
    const literalPredicate = or(
      ...literalTerms.map(
        (term) => sql`${storyChunk.content} LIKE ${`%${escapeLikeTerm(term)}%`} ESCAPE ${"\\"}`
      )
    )
    if (literalPredicate) {
      try {
        rows = await db
          .select({
            id: storyChunk.id,
            sourceId: storyChunk.sourceId,
            sourceType: storyChunk.sourceType,
            sourceTitle: storyChunk.sourceTitle,
            content: storyChunk.content,
          })
          .from(storyChunk)
          .where(and(eq(storyChunk.projectId, projectId), literalPredicate))
          .orderBy(desc(storyChunk.sourceOrder), desc(storyChunk.chunkIndex))
          .limit(Math.min(limit, 12))
      } catch {
        // Long-text recall is supplemental context. A search backend failure
        // must never turn an otherwise valid AI request into HTTP 500.
        rows = []
      }
    }
  }
  if (rows.length === 0) {
    try {
      rows = await db
        .select({
          id: storyChunk.id,
          sourceId: storyChunk.sourceId,
          sourceType: storyChunk.sourceType,
          sourceTitle: storyChunk.sourceTitle,
          content: storyChunk.content,
        })
        .from(storyChunk)
        .where(eq(storyChunk.projectId, projectId))
        .orderBy(desc(storyChunk.sourceOrder), desc(storyChunk.chunkIndex))
        .limit(Math.min(limit, 8))
    } catch {
      return []
    }
  }

  const bounded: LongTextMatch[] = []
  let chars = 0
  for (const row of rows) {
    if (chars >= MAX_RETRIEVED_CHARS) {
      break
    }
    const content = row.content.slice(0, MAX_RETRIEVED_CHARS - chars)
    bounded.push({ ...row, content })
    chars += content.length
  }
  return bounded
}
