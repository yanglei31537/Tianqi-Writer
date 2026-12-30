import type { ManuscriptBlock } from "@/lib/manuscript"
import { cn } from "@/lib/utils"

// Render text through React, including any HTML-looking fragments in the draft.
export function ManuscriptPreview({ blocks }: { blocks: ManuscriptBlock[] }) {
  return (
    <div className="space-y-2 whitespace-pre-wrap leading-7 [overflow-wrap:anywhere]">
      {blocks.map(({ tag: Tag, runs, centered }, index) => (
        <Tag
          className={cn(
            Tag === "h2" && "font-semibold text-lg",
            Tag === "h3" && "font-semibold text-base",
            Tag === "p" && (centered ? "text-center" : "indent-[2em]")
          )}
          // biome-ignore lint/suspicious/noArrayIndexKey: Read-only paragraphs have no state.
          key={index}
        >
          {runs.map(({ text, bold }, i) =>
            // biome-ignore lint/suspicious/noArrayIndexKey: Inline runs may repeat.
            bold ? <strong key={i}>{text}</strong> : text
          )}
        </Tag>
      ))}
    </div>
  )
}
