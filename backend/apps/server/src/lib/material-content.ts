interface DocumentSource {
  content: string
  kind: string
  materialSource: string | null
  materialTags: string[]
  title: string
}

// Rebuilds and explicit references must see exactly the text the material editor indexed.
export function documentText(row: DocumentSource) {
  if (row.kind !== "material") {
    return row.content
  }
  return [
    row.title,
    row.materialTags.length ? `标签　${row.materialTags.join("、")}` : null,
    row.materialSource ? `来源　${row.materialSource}` : null,
    row.content,
  ]
    .filter(Boolean)
    .join("\n")
}
