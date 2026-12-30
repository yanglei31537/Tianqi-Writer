import {
  BookOpen,
  CloudDownload,
  CloudUpload,
  FileText,
  Loader2,
  MessageSquareText,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { type CloudSyncScope, type WebDavBackup, webdavApi } from "@/lib/api/webdav"

const scopeOptions: Array<{
  description: string
  icon: typeof BookOpen
  label: string
  value: CloudSyncScope
}> = [
  {
    value: "projects",
    label: "小说项目",
    description: "所有小说项目、章节、资料、故事记忆和故事画布",
    icon: BookOpen,
  },
  {
    value: "skills",
    label: "技能（Skill）",
    description: "你创建或导入的技能及其附带文件（不含内置技能）",
    icon: WandSparkles,
  },
  {
    value: "chats",
    label: "对话记录",
    description: "所有 AI 对话、执行步骤和消息记录",
    icon: MessageSquareText,
  },
  {
    value: "memos",
    label: "备忘录",
    description: "小说资料中的备忘录与笔记；选择小说项目时已包含",
    icon: FileText,
  },
]

function backupLabel(backup: WebDavBackup): string {
  const date = new Date(backup.lastModified)
  const dateLabel = Number.isNaN(date.getTime())
    ? backup.lastModified
    : date.toLocaleString("zh-CN")
  const size =
    backup.size > 1024 * 1024
      ? `${(backup.size / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.ceil(backup.size / 1024))} KB`
  return `${dateLabel} · ${size}`
}

export function WebDavSyncDialog({
  mode,
  onOpenChange,
  onSuccess,
  open,
}: {
  mode: "download" | "upload"
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  open: boolean
}) {
  const [scopes, setScopes] = useState<CloudSyncScope[]>(["projects", "skills", "chats", "memos"])
  const [backups, setBackups] = useState<WebDavBackup[]>([])
  const [filename, setFilename] = useState("")
  const [loadingBackups, setLoadingBackups] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!(open && mode === "download")) {
      return
    }
    setLoadingBackups(true)
    webdavApi
      .listBackups()
      .then(({ backups: items }) => {
        setBackups(items)
        setFilename((current) => current || items[0]?.filename || "")
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : "无法读取云端备份"))
      .finally(() => setLoadingBackups(false))
  }, [mode, open])

  const toggleScope = (scope: CloudSyncScope, checked: boolean) => {
    setScopes((current) =>
      checked ? [...new Set([...current, scope])] : current.filter((item) => item !== scope)
    )
  }

  const submit = async () => {
    if (scopes.length === 0) {
      toast.error("请至少选择一个同步范围")
      return
    }
    if (mode === "download" && !filename) {
      toast.error("请选择一个云端备份")
      return
    }
    setSubmitting(true)
    try {
      if (mode === "upload") {
        const result = await webdavApi.upload(scopes)
        toast.success(`上传完成：${result.filename}`)
      } else {
        const result = await webdavApi.download(filename, scopes)
        const { summary } = result
        toast.success(
          `恢复完成：${summary.projects} 本小说、${summary.skills} 个 Skill、${summary.chats} 个对话`
        )
        for (const warning of summary.warnings) {
          toast.warning(warning)
        }
      }
      onOpenChange(false)
      onSuccess()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "WebDAV 同步失败")
    } finally {
      setSubmitting(false)
    }
  }

  const isUpload = mode === "upload"
  const TitleIcon = isUpload ? CloudUpload : CloudDownload
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 text-2xl">
            <TitleIcon className="size-7 text-primary" />
            WebDAV {isUpload ? "上传" : "下载"}
          </DialogTitle>
          <DialogDescription>
            {isUpload
              ? "创建一份带时间版本的云端备份，不会删除以前的备份。"
              : "从云端恢复为新副本；同名小说、对话和 Skill 不会覆盖本地数据。"}
          </DialogDescription>
        </DialogHeader>

        {!isUpload && (
          <div className="space-y-2">
            <div className="font-medium text-sm">选择云端备份</div>
            <Select
              disabled={loadingBackups || backups.length === 0}
              onValueChange={setFilename}
              value={filename}
            >
              <SelectTrigger>
                <SelectValue placeholder={loadingBackups ? "正在读取云端…" : "暂无可用备份"} />
              </SelectTrigger>
              <SelectContent>
                {backups.map((backup) => (
                  <SelectItem key={backup.filename} value={backup.filename}>
                    {backupLabel(backup)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-3">
          <div className="font-medium">选择同步范围</div>
          {scopeOptions.map((option) => {
            const Icon = option.icon
            const checked = scopes.includes(option.value)
            return (
              <label
                className="flex cursor-pointer items-start gap-4 rounded-lg border p-4 transition-colors hover:bg-muted/50"
                htmlFor={`${mode}-${option.value}`}
                key={option.value}
              >
                <Checkbox
                  checked={checked}
                  className="mt-1 size-5"
                  id={`${mode}-${option.value}`}
                  onCheckedChange={(value) => toggleScope(option.value, value === true)}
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
          <Button
            disabled={submitting || scopes.length === 0 || !(isUpload || filename)}
            onClick={submit}
            size="lg"
          >
            {submitting ? <Loader2 className="animate-spin" /> : <TitleIcon />}
            {submitting ? "同步中…" : `开始${isUpload ? "上传" : "下载"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
