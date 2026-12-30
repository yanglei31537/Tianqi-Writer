import { create, insertMultiple, search } from "@orama/orama"

const VECTOR_SIZE = 256
const MAX_INDEXED_TEXT_CHARS = 6000
const HAN_SEQUENCE_PATTERN = /\p{Script=Han}+/gu
const WORD_PATTERN = /[a-z0-9][a-z0-9_-]*/g

export type StoryContextCategory = "character" | "location" | "lore" | "plot" | "chapter" | "memory"

export interface StoryContextDocument {
  category: StoryContextCategory
  content: string
  id: string
  title: string
}

function tokensFor(text: string): string[] {
  const normalized = text.toLocaleLowerCase("zh-CN")
  const tokens: string[] = normalized.match(WORD_PATTERN) ?? []
  for (const sequence of normalized.match(HAN_SEQUENCE_PATTERN) ?? []) {
    const characters = [...sequence]
    if (characters.length === 1) {
      tokens.push(characters[0])
      continue
    }
    for (let index = 0; index < characters.length - 1; index += 1) {
      tokens.push(characters.slice(index, index + 2).join(""))
      if (index < characters.length - 2) {
        tokens.push(characters.slice(index, index + 3).join(""))
      }
    }
  }
  return tokens
}

function hashToken(token: string): number {
  let hash = 5381
  for (let index = 0; index < token.length; index += 1) {
    hash = (hash * 33 + token.charCodeAt(index)) % 2_147_483_647
  }
  return hash
}

/**
 * Offline feature-hash embedding. It deliberately needs no external embedding
 * API, so retrieval works with every configured model provider and in local
 * Ollama-only installations. Chinese bi/tri-grams preserve names and concepts.
 */
export function localTextEmbedding(text: string): number[] {
  const vector = Array.from({ length: VECTOR_SIZE }, () => 0)
  const frequencies = new Map<string, number>()
  for (const token of tokensFor(text)) {
    frequencies.set(token, (frequencies.get(token) ?? 0) + 1)
  }
  for (const [token, frequency] of frequencies) {
    const hash = hashToken(token)
    const index = hash % VECTOR_SIZE
    const sign = hash % 2 === 0 ? 1 : -1
    vector[index] += sign * (1 + Math.log(frequency))
  }
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0))
  return magnitude > 0 ? vector.map((value) => value / magnitude) : vector
}

function searchableText(text: string): string {
  return tokensFor(text).join(" ")
}

export async function retrieveStoryContext(
  documents: StoryContextDocument[],
  query: string,
  limit = 36
): Promise<StoryContextDocument[]> {
  if (documents.length === 0) {
    return []
  }
  const trimmedQuery = query.trim()
  if (!trimmedQuery) {
    return documents.slice(0, limit)
  }

  const database = create({
    schema: {
      sourceId: "string",
      category: "string",
      title: "string",
      content: "string",
      searchText: "string",
      embedding: `vector[${VECTOR_SIZE}]`,
    } as const,
  })
  await insertMultiple(
    database,
    documents.map((document) => {
      const combined = `${document.title}\n${document.content}`.slice(0, MAX_INDEXED_TEXT_CHARS)
      return {
        sourceId: document.id,
        category: document.category,
        title: document.title,
        content: document.content,
        searchText: searchableText(combined),
        embedding: localTextEmbedding(combined),
      }
    })
  )

  const result = await search(database, {
    mode: "hybrid",
    term: searchableText(trimmedQuery.slice(0, MAX_INDEXED_TEXT_CHARS)),
    properties: ["title", "searchText"],
    vector: {
      value: localTextEmbedding(trimmedQuery),
      property: "embedding",
    },
    similarity: 0.05,
    hybridWeights: { text: 0.65, vector: 0.35 },
    limit: Math.max(1, Math.min(80, limit)),
  })

  return result.hits.map((hit) => ({
    id: hit.document.sourceId,
    category: hit.document.category as StoryContextCategory,
    title: hit.document.title,
    content: hit.document.content,
  }))
}
