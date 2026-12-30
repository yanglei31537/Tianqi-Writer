export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict"

function formatTime(isoDate: string): string {
  return new Date(isoDate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

export function saveStatusText(state: SaveState, savedAt: string | null): string {
  switch (state) {
    case "dirty":
      return "有未保存的更改"
    case "saving":
      return "正在保存…"
    case "error":
      return "保存失败，下次编辑时将重试"
    case "conflict":
      return "内容已在其他位置修改，请刷新后继续"
    case "saved":
      return savedAt ? `已于 ${formatTime(savedAt)} 保存` : "已保存"
    default:
      return savedAt ? `上次保存于 ${formatTime(savedAt)}` : "尚未保存"
  }
}
