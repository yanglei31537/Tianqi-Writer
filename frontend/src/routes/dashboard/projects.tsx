import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { EmptyShelfArt } from "@/components/book-cover"
import { CoverField } from "@/components/cover-dialog"
import DashboardHeader from "@/components/dashboard-header"
import { EditProjectDialog } from "@/components/edit-project-dialog"
import { ProjectCard } from "@/components/project-card"
import { ShelfTrash } from "@/components/project-trash"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { WritingStats } from "@/components/writing-stats"
import { api, type Project } from "@/lib/api"

export const Route = createFileRoute("/dashboard/projects")({
  component: ProjectsPage,
})

interface CreateProjectForm {
  coverImage?: string | null
  description: string
  genre: string
  targetWordCount: string
  title: string
  type: "novel" | "trilogy" | "series" | "short_story_collection" | "graphic_novel" | "screenplay"
  visibility: "private" | "organization" | "public"
}

function ProjectsPage() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [createForm, setCreateForm] = useState<CreateProjectForm>({
    title: "",
    description: "",
    type: "novel",
    genre: "",
    targetWordCount: "",
    visibility: "private",
  })

  // Fetch projects
  const {
    data: projects,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["projects"],
    queryFn: async () => {
      const result = await api.projects.list()
      return result
    },
  })

  // Create project mutation
  const createProjectMutation = useMutation({
    mutationFn: async (data: CreateProjectForm) => {
      const result = await api.projects.create({
        title: data.title,
        ...(data.coverImage === undefined ? {} : { coverImage: data.coverImage }),
        description: data.description || null,
        type: data.type,
        genre: data.genre || null,
        targetWordCount: data.targetWordCount ? Number.parseInt(data.targetWordCount, 10) : null,
        visibility: data.visibility,
      })
      return result
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] })
      setIsCreateDialogOpen(false)
      setCreateForm({
        title: "",
        description: "",
        type: "novel",
        genre: "",
        targetWordCount: "",
        visibility: "private",
      })
      // Drop new writers straight into the editor instead of back on the list
      navigate({ to: "/projects/$projectId/write", params: { projectId: result.id } })
    },
    onError: (_error) => {
      toast.error("新书没有建成，请重试")
    },
  })

  const handleCreateProject = () => {
    if (createProjectMutation.isPending) {
      return
    }
    const target = Number(createForm.targetWordCount)
    if (createForm.targetWordCount && (!Number.isSafeInteger(target) || target <= 0)) {
      toast.error("目标字数请填写正整数，也可以留空。")
      return
    }
    if (!createForm.title.trim()) {
      toast.error("先起个书名")
      return
    }
    createProjectMutation.mutate(createForm)
  }

  const count = projects?.length ?? 0

  return (
    <div className="mx-auto max-w-[1160px] px-4 py-5 sm:px-8 sm:py-10 lg:px-12">
      <DashboardHeader
        title={
          <div className="flex items-baseline gap-3">
            <h1 className="font-bold text-2xl tracking-tight sm:text-3xl">书架</h1>
            {count > 0 && (
              <span className="hidden text-muted-foreground text-sm sm:inline">{count} 本</span>
            )}
          </div>
        }
      >
        <ShelfTrash />
        <Dialog
          onOpenChange={(open) => {
            if (!open) {
              setCreateForm((prev) => ({ ...prev, coverImage: undefined }))
            }
            setIsCreateDialogOpen(open)
          }}
          open={isCreateDialogOpen}
        >
          {count > 0 && (
            <DialogTrigger asChild>
              <Button className="ml-1 gap-1 sm:ml-3 sm:gap-2">
                <Plus className="h-4 w-4" />
                开新书
              </Button>
            </DialogTrigger>
          )}
          <DialogContent
            className="max-h-[90dvh] overflow-y-auto rounded-3xl sm:max-w-md"
            onOpenAutoFocus={(event) => {
              const field = document.getElementById("title")
              if (field) {
                event.preventDefault()
                field.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>开一本新书</DialogTitle>
              <DialogDescription>先起个书名就行，其余的之后随时可以改。</DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <CoverField
                  image={createForm.coverImage}
                  onChange={(coverImage) => setCreateForm((prev) => ({ ...prev, coverImage }))}
                  title={createForm.title}
                  type={createForm.type}
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <Label htmlFor="title">书名 *</Label>
                  <Input
                    id="title"
                    onChange={(e) => setCreateForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="例如：远方的灯塔"
                    value={createForm.title}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">简介</Label>
                <Textarea
                  id="description"
                  onChange={(e) =>
                    setCreateForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  placeholder="用一两句话介绍你的作品…"
                  value={createForm.description}
                />
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="type">作品类型</Label>
                  <Select
                    onValueChange={(
                      value:
                        | "novel"
                        | "trilogy"
                        | "series"
                        | "short_story_collection"
                        | "graphic_novel"
                        | "screenplay"
                    ) => setCreateForm((prev) => ({ ...prev, type: value }))}
                    value={createForm.type}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="novel">长篇小说</SelectItem>
                      <SelectItem value="trilogy">三部曲</SelectItem>
                      <SelectItem value="series">系列作品</SelectItem>
                      <SelectItem value="short_story_collection">短篇小说集</SelectItem>
                      <SelectItem value="graphic_novel">图像小说</SelectItem>
                      <SelectItem value="screenplay">剧本</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="genre">题材</Label>
                    <Input
                      id="genre"
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, genre: e.target.value }))
                      }
                      placeholder="例如：奇幻、科幻"
                      value={createForm.genre}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="targetWordCount">目标字数</Label>
                    <Input
                      id="targetWordCount"
                      min="1"
                      onChange={(e) =>
                        setCreateForm((prev) => ({ ...prev, targetWordCount: e.target.value }))
                      }
                      placeholder="50000"
                      type="number"
                      value={createForm.targetWordCount}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="visibility">可见范围</Label>
                  <Select
                    onValueChange={(value: "private" | "organization" | "public") =>
                      setCreateForm((prev) => ({ ...prev, visibility: value }))
                    }
                    value={createForm.visibility}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="private">仅自己</SelectItem>
                      <SelectItem value="organization">团队可见</SelectItem>
                      <SelectItem value="public">公开</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button
                onClick={() => {
                  setCreateForm((prev) => ({ ...prev, coverImage: undefined }))
                  setIsCreateDialogOpen(false)
                }}
                variant="outline"
              >
                取消
              </Button>
              <Button disabled={createProjectMutation.isPending} onClick={handleCreateProject}>
                {createProjectMutation.isPending ? "正在创建…" : "开始写"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DashboardHeader>
      {isLoading && (
        <p className="py-20 text-center text-muted-foreground text-sm">正在读取书架…</p>
      )}
      {isError && (
        <div className="flex flex-col items-center gap-4 py-20">
          <p>暂时无法读取书架</p>
          <Button onClick={() => refetch()} variant="secondary">
            重试
          </Button>
        </div>
      )}
      {count > 0 && (
        <>
          <WritingStats />
          <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(min(100%,25rem),1fr))] gap-x-12 gap-y-12 pb-8">
            {projects?.map((project) => (
              <ProjectCard
                featured={count === 1}
                key={project.id}
                onEdit={setEditingProject}
                project={project}
              />
            ))}
          </div>
        </>
      )}
      {projects && !isError && count === 0 && (
        <div className="flex min-h-[72dvh] flex-col items-center justify-center py-10 text-center">
          <EmptyShelfArt />
          <h2 className="font-semibold text-xl">书架还是空的</h2>
          <p className="mt-2 mb-6 text-muted-foreground text-sm">起个书名，就可以开始写了。</p>
          <Button onClick={() => setIsCreateDialogOpen(true)} size="lg">
            <Plus /> 开第一本书
          </Button>
        </div>
      )}
      {editingProject && (
        <EditProjectDialog
          onOpenChange={(open) => {
            if (!open) {
              setEditingProject(null)
            }
          }}
          open={!!editingProject}
          project={editingProject}
        />
      )}
    </div>
  )
}
