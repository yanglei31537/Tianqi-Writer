import { type RefObject, useLayoutEffect, useRef } from "react"

type Field = HTMLTextAreaElement | HTMLInputElement
const LINE_BREAK = /\r\n?|\n/g

interface VoiceTarget {
  end: number
  field: Field
  scopeKey: string
  start: number
  value: string
}

// Dictation may finish after a document reload, a session switch, or a background edit.
// Both the original DOM selection and the backing value must still belong to this field.
export function useVoiceField(
  ref: RefObject<Field | null>,
  scopeKey: string,
  read: () => string | undefined,
  write: (next: string) => void,
  protectFullSelection = false
) {
  const target = useRef<VoiceTarget | null>(null)
  useLayoutEffect(
    () => () => {
      if (target.current?.scopeKey === scopeKey) {
        target.current = null
      }
    },
    [scopeKey]
  )

  function onStart() {
    const field = ref.current
    target.current = field && {
      field,
      scopeKey,
      value: field.value,
      start: field.selectionStart ?? field.value.length,
      end: field.selectionEnd ?? field.value.length,
    }
  }

  function onInsert(text: string): true | string {
    const saved = target.current
    const field = ref.current
    if (
      !(saved && field) ||
      saved.scopeKey !== scopeKey ||
      field !== saved.field ||
      !field.isConnected ||
      field.disabled ||
      field.readOnly ||
      field.closest(".hidden, [hidden]") ||
      field.value !== saved.value ||
      read()?.replace(LINE_BREAK, "\n") !== saved.value
    ) {
      return "输入位置或原文已改变。请复制听写稿，回到目标位置粘贴。"
    }
    const insert = text.replace(LINE_BREAK, field instanceof HTMLInputElement ? " " : "\n")
    if (!insert.trim()) {
      return "请先填写要插入的文字。"
    }
    const append = protectFullSelection && saved.start === 0 && saved.end === saved.value.length
    const start = append ? saved.end : saved.start
    const next = saved.value.slice(0, start) + insert + saved.value.slice(saved.end)
    const cursor = start + insert.length
    target.current = null
    write(next)
    requestAnimationFrame(() => {
      if (ref.current === field && field.value === next && field.isConnected) {
        field.focus()
        field.setSelectionRange(cursor, cursor)
      }
    })
    return true
  }

  return { scopeKey, onStart, onInsert, getTarget: () => ref.current }
}
