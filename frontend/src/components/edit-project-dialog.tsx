import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { toast } from "sonner"
import { CoverField } from "@/components/cover-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { api, type Project } from "@/lib/api"

interface EditProjectForm {
  coverImage?: string | null
  description: string
  genre: string
  targetWordCount: string
  title: string
  type: "novel" | "trilogy" | "series" | "short_story_collection" | "graphic_novel" | "screenplay"
  visibility: "private" | "organization" | "public"
}

interface EditProjectDialogProps {
  onOpenChange: (open: boolean) => void
  open: boolean
  project: Project
}

export function EditProjectDialog({ project, open, onOpenChange }: EditProjectDialogProps) {
  const queryClient = useQueryClient()
  const [editForm, setEditForm] = useState<EditProjectForm>({
    title: project.title,
    description: project.description || "",
    type: project.type,
    genre: project.genre || "",
    targetWordCount: project.targetWordCount?.toString() || "",
    visibility: project.visibility,
  })

  // Update project mutation
  const updateProjectMutation = useMutation({
    mutationFn: async (data: EditProjectForm) => {
      if (!api.projects.update) {
        throw new Error("项目更新功能暂不可用")
      }
      const result = await api.projects.update(project.id, {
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] })
      queryClient.invalidateQueries({ queryKey: ["project", project.id] })
      onOpenChange(false)
      toast.success("资料已更新", {
        description: "你的更改已保存。",
      })
    },
    onError: (error) => {
      toast.error("项目更新失败", {
        description: error instanceof Error ? error.message : "请稍后重试。",
      })
    },
  })

  const handleUpdateProject = () => {
    if (!editForm.title.trim()) {
      toast.error("请输入项目标题")
      return
    }
    updateProjectMutation.mutate(editForm)
  }

  const handleCancel = () => {
    // Reset form to original values
    setEditForm({
      title: project.title,
      description: project.description || "",
      type: project.type,
      genre: project.genre || "",
      targetWordCount: project.targetWordCount?.toString() || "",
      visibility: project.visibility,
    })
    onOpenChange(false)
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto rounded-3xl sm:max-w-md"
        onOpenAutoFocus={(event) => {
          const field = document.getElementById("edit-title")
          if (field) {
            event.preventDefault()
            field.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>修改作品资料</DialogTitle>
          <DialogDescription>封面和书籍资料会在保存后一起更新。</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <CoverField
              image={editForm.coverImage === undefined ? project.coverImage : editForm.coverImage}
              onChange={(coverImage) => setEditForm((prev) => ({ ...prev, coverImage }))}
              title={editForm.title}
              type={editForm.type}
            />
            <div className="min-w-0 flex-1 space-y-2">
              <Label htmlFor="edit-title">书名 *</Label>
              <Input
                id="edit-title"
                onChange={(e) => setEditForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="例如：远方的灯塔"
                value={editForm.title}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-description">简介</Label>
            <Textarea
              id="edit-description"
              onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="用一两句话介绍你的作品…"
              value={editForm.description}
            />
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-type">项目类型</Label>
              <Select
                onValueChange={(
                  value:
                    | "novel"
                    | "trilogy"
                    | "series"
                    | "short_story_collection"
                    | "graphic_novel"
                    | "screenplay"
                ) => setEditForm((prev) => ({ ...prev, type: value }))}
                value={editForm.type}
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
                <Label htmlFor="edit-genre">题材</Label>
                <Input
                  id="edit-genre"
                  onChange={(e) => setEditForm((prev) => ({ ...prev, genre: e.target.value }))}
                  placeholder="例如：奇幻、科幻"
                  value={editForm.genre}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-targetWordCount">目标字数</Label>
                <Input
                  id="edit-targetWordCount"
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, targetWordCount: e.target.value }))
                  }
                  placeholder="50000"
                  type="number"
                  value={editForm.targetWordCount}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-visibility">可见范围</Label>
              <Select
                onValueChange={(value: "private" | "organization" | "public") =>
                  setEditForm((prev) => ({ ...prev, visibility: value }))
                }
                value={editForm.visibility}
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
          <Button onClick={handleCancel} variant="outline">
            取消
          </Button>
          <Button disabled={updateProjectMutation.isPending} onClick={handleUpdateProject}>
            {updateProjectMutation.isPending ? "更新中…" : "保存更改"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
