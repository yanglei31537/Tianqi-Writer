import { createFileRoute } from "@tanstack/react-router"
import { FileText } from "lucide-react"

export const Route = createFileRoute("/dashboard/project/$projectId/outline")({
  component: ProjectOutlinePage,
})

function ProjectOutlinePage() {
  return (
    <div className="flex-1 p-8">
      <div className="mx-auto max-w-4xl">
        <div className="py-12 text-center">
          <FileText className="mx-auto mb-4 h-16 w-16 opacity-50" />
          <h3 className="mb-2 font-medium text-xl">请在项目中使用故事画布</h3>
          <p>故事画布已集成到每个项目中。使用新的画布工具，通过拖放元素创建和管理故事结构。</p>
        </div>
      </div>
    </div>
  )
}
