import { createFileRoute } from "@tanstack/react-router"
import { Settings } from "lucide-react"

export const Route = createFileRoute("/dashboard/project/$projectId/settings")({
  component: ProjectSettingsPage,
})

function ProjectSettingsPage() {
  return (
    <div className="flex-1 p-8">
      <div className="mx-auto max-w-4xl">
        <div className="py-12 text-center">
          <Settings className="mx-auto mb-4 h-16 w-16 opacity-50" />
          <h3 className="mb-2 font-medium text-xl">项目设置即将上线</h3>
          <p>你将可以在这里配置项目标题、简介、类型、题材、可见范围和导出选项。</p>
        </div>
      </div>
    </div>
  )
}
