import type { PendingCall } from "./agent-catalog"

const lookups: Record<string, string> = {
  人物: "characters",
  地点: "locations",
  设定: "all",
  世界观: "lore",
  记忆: "memory",
  细纲: "beats",
  构思: "canvas",
  统计: "stats",
}
const command = /^[/／](\S+)(?:\s+([\s\S]+))?$/u
export interface LocalCommand {
  call?: PendingCall
  help?: string
  unknownCommand?: string
}
export function directCommand(message: string, next?: PendingCall): LocalCommand | undefined {
  const match = command.exec(message.trim())
  if (!match) {
    return
  }
  const key = match[1]
  const text = match[2]?.trim()
  const query = text ? { query: text } : {}
  switch (key) {
    case "下一页":
      return next ? { call: next } : { help: "这次查询没有下一页。" }
    case "工具":
    case "帮助":
      return {
        help: "可直接查询本书，无需连接模型。\n\n/目录　/阅读 第一章　/搜索 关键词　/素材\n\n/设定　/人物　/地点　/世界观　/记忆　/构思\n\n/细纲 第一章　/统计　/版本 第一章　/检查 第一章\n\n/模板 三幕式　/技能 场景引擎",
      }
    case "目录":
    case "素材":
      return {
        call: {
          name: "file_list",
          arguments: { ...query, scope: key === "素材" ? "materials" : "all" },
        },
      }
    case "检查":
      return { call: { name: "chapter_check", arguments: { path: text ?? "当前章节" } } }
    case "技能":
    case "技能库":
      return { call: { name: "skill_view", arguments: text ? { skill: text } : {} } }
    case "模板":
      return {
        call: {
          name: "writing_guide",
          arguments: { kind: "outline", ...query },
        },
      }
    case "搜索":
      return text
        ? { call: { name: "story_search", arguments: query } }
        : { help: "请在“/搜索”后输入要找的文字，例如 /搜索 灯塔。" }
    case "读取":
    case "阅读":
    case "版本":
      return {
        call: {
          name: key === "版本" ? "version_read" : "file_read",
          arguments: { path: text ?? "当前章节" },
        },
      }
    default:
      if (Object.hasOwn(lookups, key)) {
        return {
          call: {
            name: "story_lookup",
            arguments: { category: lookups[key], ...(key === "细纲" ? { path: text } : query) },
          },
        }
      }
      return { unknownCommand: key, help: "没有这个书内指令。输入 /工具 查看可用指令。" }
  }
}
