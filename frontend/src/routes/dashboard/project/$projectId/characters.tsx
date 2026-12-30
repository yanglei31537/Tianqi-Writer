import { createFileRoute } from "@tanstack/react-router"
import { Users } from "lucide-react"

export const Route = createFileRoute("/dashboard/project/$projectId/characters")({
  component: ProjectCharactersPage,
})

function ProjectCharactersPage() {
  return (
    <div className="flex-1 p-8">
      <div className="mx-auto max-w-4xl">
        <div className="py-12 text-center">
          <Users className="mx-auto mb-4 h-16 w-16 opacity-50" />
          <h3 className="mb-2 font-medium text-xl">角色管理即将上线</h3>
          <p>你将可以在这里创建和管理项目角色，包括人物档案、关系和成长弧线。</p>
        </div>
      </div>
    </div>
  )
}
