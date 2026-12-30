import { z } from "zod"
export const aliasSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((s) => s.isWellFormed())
  )
  .max(200)
  .transform((items) => [...new Set(items)])
  .optional()

// A null column denotes legacy or imported entries. An explicit [] suppresses old aliases.
export function entityAliases(entity: {
  aliases: string[] | null
  metadata: string | null
}): string[] {
  if (entity.aliases !== null) {
    return entity.aliases
  }
  try {
    const raw = JSON.parse(entity.metadata ?? "{}")?.aliases
    const result = aliasSchema.safeParse(raw)
    return result.success ? (result.data ?? []) : []
  } catch {
    return []
  }
}
