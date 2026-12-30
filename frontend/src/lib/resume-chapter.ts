interface Entry {
  id: string
  order: number
  updatedAt: string
}

// The book list ranks volumes, creation time and order when SQLite timestamps
// tie at the second. Use that exact result for ties if the shelf is in cache.
export function mostRecentChapter<T extends Entry>(chapters: T[], shelfId?: string | null) {
  return chapters.reduce<T | undefined>((recent, chapter) => {
    if (!recent || chapter.updatedAt > recent.updatedAt) {
      return chapter
    }
    if (chapter.updatedAt < recent.updatedAt || recent.id === shelfId) {
      return recent
    }
    return chapter.id === shelfId || chapter.order > recent.order ? chapter : recent
  }, undefined)
}
