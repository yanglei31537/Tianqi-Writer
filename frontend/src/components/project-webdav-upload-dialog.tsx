import {
  BookText,
  BrainCircuit,
  CloudUpload,
  FileText,
  Loader2,
  MessageSquareText,
  StickyNote,
  WandSparkles,
} from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { type ProjectBackupPart, webdavApi } from "@/lib/api/webdav"

const essentialParts: ProjectBackupPart[] = ["chapters", "materials", "memory", "memos"]

const partOptions: Array<{
  description: string
  icon: typeof BookText
  label: string
  value: ProjectBackupPart
}> = [
  {
    value: "chapters",
    label: "章节正文",
    description: "当前小说的全部章节正文与写作记录",
    icon: BookText,
  },
  {
    value: "materials",
    label: "小说资料",
    description: "世界观、人物库、章节摘要和其他资料文件",
    icon: FileText,
  },
  {
    value: "memory",
    label: "故事记忆",
    description: "伏笔、人物状态、一致性事实、写作流程和故事画布",
    icon: BrainCircuit,
  },
  {
    value: "chats",
    label: "本书对话记录",
    description: "只上传关联当前小说的 Agent 对话和执行步骤",
    icon: MessageSquareText,
  },
  {
    value: "skills",
    label: "本书技能（Skill）",
    description: "只上传绑定当前小说的自定义 Skill 与附带文件",
    icon: WandSparkles,
  },
  {
    value: "memos",
    label: "备忘录",
    description: "当前小说资料中的备忘录和创作笔记",
    icon: StickyNote,
  },
]

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  }
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`
}

export function ProjectWebDavUploadDialog({
  onOpenChange,
  open,
  projectId,
  projectTitle,
}: {
  onOpenChange: (open: boolean) => void
  open: boolean
  projectId: string
  projectTitle: string
}) {
  const [parts, setParts] = useState<ProjectBackupPart[]>(essentialParts)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setParts(essentialParts)
    }
  }, [open])

  const togglePart = (part: ProjectBackupPart, checked: boolean) => {
    setParts((current) =>
      checked ? [...new Set([...current, part])] : current.filter((item) => item !== part)
    )
  }

  const submit = async () => {
    if (parts.length === 0) {
      toast.error("请至少选择一项要上传的内容")
      return
    }
    setSubmitting(true)
    try {
      const result = await webdavApi.uploadProject(projectId, parts)
      toast.success(`《${projectTitle}》已上传到 WebDAV`, {
        description: `${formatBytes(result.bytes)} · ${parts.length} 项内容 · 已保留旧备份`,
      })
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "当前小说上传失败")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 text-2xl">
            <CloudUpload className="size-7 text-primary" />
            上传《{projectTitle}》
          </DialogTitle>
          <DialogDescription>
            本次只备份当前小说。未勾选的内容不会上传，也不会占用云盘空间。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="font-medium">选择上传内容</div>
          {partOptions.map((option) => {
            const Icon = option.icon
            const checked = parts.includes(option.value)
            return (
              <label
                className="flex cursor-pointer items-start gap-4 rounded-lg border p-4 transition-colors hover:bg-muted/50"
                htmlFor={`project-webdav-${option.value}`}
                key={option.value}
              >
                <Checkbox
                  checked={checked}
                  className="mt-1 size-5"
                  id={`project-webdav-${option.value}`}
                  onCheckedChange={(value) => togglePart(option.value, value === true)}
                />
                <Icon className="mt-0.5 size-6 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block font-medium text-base">{option.label}</span>
                  <span className="block text-muted-foreground text-sm">{option.description}</span>
                </span>
              </label>
            )
          })}
        </div>

        <DialogFooter>
          <Button disabled={submitting} onClick={() => onOpenChange(false)} variant="ghost">
            取消
          </Button>
          <Button disabled={submitting || parts.length === 0} onClick={submit} size="lg">
            {submitting ? <Loader2 className="animate-spin" /> : <CloudUpload />}
            {submitting ? "正在上传…" : "开始上传"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
