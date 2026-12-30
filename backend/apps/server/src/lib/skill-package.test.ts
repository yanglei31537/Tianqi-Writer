import { strToU8, zipSync } from "fflate"
import { describe, expect, it } from "vitest"
import { parseSkillPackage } from "./skill-package"

describe("Skill package import", () => {
  it("keeps SKILL.md and referenced package files", async () => {
    const archive = zipSync({
      "novel-writer/SKILL.md": strToU8(
        "---\nname: 小说写作器\ndescription: 长篇小说流程\n---\n\n先 file_read 人物库，再写章节。"
      ),
      "novel-writer/references/templates.md": strToU8("# 章节模板\n\n目标、冲突、转折"),
    })
    const file = new File([archive], "novel-writer.zip", { type: "application/zip" })

    const parsed = await parseSkillPackage(file)

    expect(parsed.name).toBe("小说写作器")
    expect(parsed.files).toHaveLength(2)
    expect(parsed.manifest.capabilities).toEqual(["file_read"])
    expect(parsed.files.some((item) => item.path.endsWith("references/templates.md"))).toBe(true)
  })

  it("rejects archive path traversal", async () => {
    const archive = zipSync({
      "../SKILL.md": strToU8("# unsafe"),
    })
    const file = new File([archive], "unsafe.zip", { type: "application/zip" })

    await expect(parseSkillPackage(file)).rejects.toThrow("不安全路径")
  })
})
