import { closeHistory } from "@tiptap/pm/history"
import { Fragment, Slice } from "@tiptap/pm/model"
import { TextSelection } from "@tiptap/pm/state"
import type { Editor } from "@tiptap/react"
import type { ManuscriptBlock } from "@/lib/manuscript"

/**
 * As with voice input, use text nodes and an isolated undo step. An explicit
 * rewrite joins the edges of the selected sentence. A continuation inserts
 * new paragraphs without replacing any existing text.
 */
export function insertManuscript(
  editor: Editor,
  blocks: ManuscriptBlock[],
  target: number | { from: number; to: number }
) {
  if (editor.isDestroyed || !editor.isEditable || !blocks.length) {
    return false
  }
  const { doc, schema, storedMarks } = editor.state
  const { from, to } = typeof target === "number" ? { from: target, to: target } : target
  // Ctrl+A and clamped continuation positions can point outside the last paragraph.
  const selection = TextSelection.between(doc.resolve(from), doc.resolve(to))
  if (!(selection instanceof TextSelection)) {
    return false
  }
  const { $from: start, $to: end } = selection
  const inline = typeof target !== "number"
  const marks = inline ? (storedMarks ?? start.marksAcross(end) ?? start.marks()) : []
  const bold = schema.marks.bold.create().addToSet(marks)
  const nodes = blocks.map(({ runs, tag, centered }) => {
    const content = runs.map((run) => schema.text(run.text, run.bold ? bold : marks))
    if (tag !== "p") {
      return schema.nodes.heading.create({ level: tag === "h2" ? 2 : 3 }, content)
    }
    return schema.nodes.paragraph.create(centered ? { textAlign: "center" } : null, content)
  })
  const open = (block?: ManuscriptBlock) => Number(inline && block?.tag === "p" && !block.centered)
  const tr = closeHistory(editor.state.tr)
  tr.setSelection(selection)
  tr.replaceSelection(new Slice(Fragment.from(nodes), open(blocks[0]), open(blocks.at(-1))))
  if (!tr.docChanged) {
    return false
  }
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.dispatch(closeHistory(editor.state.tr))
  editor.commands.focus()
  return true
}
