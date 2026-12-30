import { createFileRoute } from "@tanstack/react-router"
import {
  CheckCircle2,
  ChevronRight,
  Cloud,
  CloudDownload,
  CloudUpload,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
} from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { PreferencesPage } from "@/components/preferences-page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { WebDavSyncDialog } from "@/components/webdav-sync-dialog"
import { type WebDavAuthType, type WebDavConfig, webdavApi } from "@/lib/api/webdav"
import { localRuntimeClient, type ManagedStorageDirectories } from "@/lib/local-runtime-client"

interface FormState {
  authType: WebDavAuthType
  endpoint: string
  password: string
  remotePath: string
  username: string
}

const emptyForm: FormState = {
  endpoint: "",
  username: "",
  password: "",
  authType: "password",
  remotePath: "/TianqiWriter",
}

function formatDate(value: string | null): string {
  if (!value) {
    return "尚未同步"
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN")
}

function connectionFormError(form: FormState, hasSavedPassword: boolean): string | null {
  if (!form.endpoint.trim()) {
    return "请填写云盘提供的 WebDAV 地址。"
  }
  if (!form.username.trim()) {
    return "请填写 WebDAV 账号。"
  }
  if (!(form.password || hasSavedPassword)) {
    return "请填写云盘提供的密码或应用密码。"
  }
  if (!form.remotePath.trim()) {
    return "请填写远程目录，例如 /TianqiWriter。"
  }
  return null
}

function CloudSettingsPage() {
  const [config, setConfig] = useState<WebDavConfig | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [dialog, setDialog] = useState<"download" | "upload" | null>(null)
  const [storage, setStorage] = useState<ManagedStorageDirectories | null>()
  const [openingStorage, setOpeningStorage] = useState<keyof ManagedStorageDirectories | null>(null)

  const loadConfig = useCallback(async () => {
    try {
      const next = await webdavApi.getConfig()
      setConfig(next)
      setForm({
        endpoint: next.endpoint,
        username: next.username,
        password: "",
        authType: next.authType,
        remotePath: next.remotePath,
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法读取 WebDAV 设置")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadConfig()
    localRuntimeClient
      .storage()
      .then(setStorage)
      .catch(() => setStorage(null))
  }, [loadConfig])

  const openStorage = async (kind: keyof ManagedStorageDirectories) => {
    setOpeningStorage(kind)
    try {
      await localRuntimeClient.openStorage(kind)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法打开数据目录")
    } finally {
      setOpeningStorage(null)
    }
  }

  const save = async () => {
    const errorMessage = connectionFormError(form, Boolean(config?.hasPassword))
    if (errorMessage) {
      toast.error(errorMessage)
      return
    }
    setSaving(true)
    try {
      await webdavApi.saveConfig({
        endpoint: form.endpoint.trim(),
        username: form.username.trim(),
        password: form.password || undefined,
        authType: form.authType,
        remotePath: form.remotePath.trim(),
      })
      toast.success("WebDAV 设置已加密保存")
      await loadConfig()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败")
    } finally {
      setSaving(false)
    }
  }

  const test = async () => {
    const errorMessage = connectionFormError(form, Boolean(config?.hasPassword))
    if (errorMessage) {
      toast.error(errorMessage)
      return
    }
    setTesting(true)
    try {
      const result = await webdavApi.test({
        endpoint: form.endpoint.trim(),
        username: form.username.trim(),
        password: form.password || undefined,
        authType: form.authType,
        remotePath: form.remotePath.trim(),
      })
      toast.success(result.message)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "连接失败")
    } finally {
      setTesting(false)
    }
  }

  const savedStatus = config?.configured ? "已保存连接" : "未设置"
  const status = config ? savedStatus : "读取失败"
  return (
    <PreferencesPage description="查看本机文件，或把作品备份到自己的云盘。" title="设置">
      <StorageSection onOpen={openStorage} opening={openingStorage} storage={storage} />
      <section className="space-y-4 rounded-3xl bg-muted p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-lg">
            <Cloud className="size-5 text-primary" /> WebDAV 云盘
          </h2>
          <span className="rounded-full bg-background px-3 py-1 text-muted-foreground text-xs">
            {loading ? "读取中…" : status}
          </span>
        </header>
        <p className="text-muted-foreground text-sm leading-6">
          支持坚果云、Nextcloud 等云盘。请填入完整的 WebDAV 地址，建议使用云盘提供的应用密码。
        </p>
        <fieldset
          className="grid min-w-0 @lg/prefs:grid-cols-2 grid-cols-1 gap-4 [&_input]:bg-background"
          disabled={loading || saving || testing}
        >
          <div className="@lg/prefs:col-span-2 space-y-2">
            <Label htmlFor="webdav-endpoint">WebDAV 服务器地址</Label>
            <Input
              id="webdav-endpoint"
              onChange={(event) =>
                setForm((current) => ({ ...current, endpoint: event.target.value }))
              }
              placeholder="https://dav.jianguoyun.com/dav/"
              value={form.endpoint}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="webdav-username">账号</Label>
            <Input
              autoComplete="username"
              id="webdav-username"
              onChange={(event) =>
                setForm((current) => ({ ...current, username: event.target.value }))
              }
              placeholder="邮箱或 WebDAV 用户名"
              value={form.username}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="webdav-password">密码或应用密码</Label>
            <Input
              autoComplete="new-password"
              id="webdav-password"
              onChange={(event) =>
                setForm((current) => ({ ...current, password: event.target.value }))
              }
              placeholder={config?.hasPassword ? "已保存，留空可沿用" : "请输入应用密码"}
              type="password"
              value={form.password}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="webdav-auth">认证方式</Label>
            <Select
              onValueChange={(value: WebDavAuthType) =>
                setForm((current) => ({ ...current, authType: value }))
              }
              value={form.authType}
            >
              <SelectTrigger id="webdav-auth">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="password">账号密码（Basic）</SelectItem>
                <SelectItem value="digest">摘要认证（Digest）</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="webdav-path">远程目录</Label>
            <Input
              id="webdav-path"
              onChange={(event) =>
                setForm((current) => ({ ...current, remotePath: event.target.value }))
              }
              placeholder="/TianqiWriter"
              value={form.remotePath}
            />
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button disabled={loading || saving || testing} onClick={save}>
            {saving ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} 保存设置
          </Button>
          <Button disabled={loading || saving || testing} onClick={test} variant="outline">
            {testing ? <Loader2 className="animate-spin" /> : <RefreshCw />} 测试连接
          </Button>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-lg">备份与恢复</h2>
        <p className="text-muted-foreground text-sm leading-6">
          {config?.configured
            ? `上次同步：${formatDate(config.lastSuccessAt)}。`
            : "请先保存云盘连接。"}
          可备份小说、写作技能、对话和备忘录。每次备份都保留一个版本，恢复时默认创建副本。
        </p>
        <div className="grid @lg/prefs:grid-cols-2 gap-3">
          {(
            [
              ["upload", CloudUpload, "备份到云盘", config?.lastUploadAt],
              ["download", CloudDownload, "从云盘恢复", config?.lastDownloadAt],
            ] as const
          ).map(([mode, Icon, label, date]) => (
            <button
              className="flex min-w-0 items-center gap-3 rounded-2xl bg-muted p-4 text-left transition-colors enabled:hover:bg-accent disabled:cursor-not-allowed disabled:text-muted-foreground"
              disabled={!config?.configured || loading || saving || testing}
              key={mode}
              onClick={() => setDialog(mode)}
              type="button"
            >
              <Icon className="size-5 shrink-0 text-primary" />
              <span className="flex-1">
                <span className="block font-medium">{label}</span>
                <span className="text-muted-foreground text-xs">
                  {date ? `上次：${formatDate(date)}` : "暂无记录"}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      </section>
      {dialog && (
        <WebDavSyncDialog
          mode={dialog}
          onOpenChange={(open) => !open && setDialog(null)}
          onSuccess={loadConfig}
          open
        />
      )}
    </PreferencesPage>
  )
}

const folders = [
  ["root", "数据目录"],
  ["projects", "小说项目"],
  ["models", "本地模型"],
  ["training", "训练与适配器"],
  ["skills", "写作技能"],
  ["logs", "运行日志"],
] as const

function StorageSection({
  storage,
  opening,
  onOpen,
}: {
  storage: ManagedStorageDirectories | null | undefined
  opening: keyof ManagedStorageDirectories | null
  onOpen: (kind: keyof ManagedStorageDirectories) => void
}) {
  return (
    <section className="space-y-3 rounded-3xl bg-muted p-4 sm:p-6">
      <h2 className="flex items-center gap-2 font-semibold text-lg">
        <HardDrive className="size-5 text-primary" /> 本机文件
      </h2>
      {storage ? (
        <>
          <p className="select-text font-mono text-muted-foreground text-xs leading-5">
            {storage.root}
          </p>
          <div className="grid @lg/prefs:grid-cols-3 @xs/prefs:grid-cols-2 gap-2">
            {folders.map(([kind, label]) => (
              <button
                className="flex min-w-0 items-center gap-2 rounded-xl bg-background px-3 py-2.5 text-left text-sm transition-colors enabled:hover:text-primary disabled:opacity-60"
                disabled={opening !== null}
                key={kind}
                onClick={() => onOpen(kind)}
                title={storage[kind]}
                type="button"
              >
                {opening === kind ? (
                  <Loader2 className="size-4 shrink-0 animate-spin" />
                ) : (
                  <FolderOpen className="size-4 shrink-0 text-primary" />
                )}
                {label}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">
          {storage === undefined
            ? "正在读取目录…"
            : "暂时无法读取目录。连接本地服务后，可在这里打开作品和模型文件夹。"}
        </p>
      )}
    </section>
  )
}

export const Route = createFileRoute("/dashboard/settings")({ component: CloudSettingsPage })
