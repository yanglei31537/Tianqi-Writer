import { createFileRoute } from "@tanstack/react-router"
import { Users } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"

function TeamPage() {
  return (
    <div className="container mx-auto space-y-6 p-6">
      <div>
        <h1 className="font-bold text-3xl">团队</h1>
        <p className="text-muted-foreground">管理团队成员与协作</p>
      </div>

      <Alert>
        <Users className="h-4 w-4" />
        <AlertDescription>
          团队管理功能即将上线。届时你可以邀请成员、分配角色，并与团队共同创作。
        </AlertDescription>
      </Alert>
    </div>
  )
}

export const Route = createFileRoute("/dashboard/team")({
  component: TeamPage,
})
