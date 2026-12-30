import { AlertCircle, CheckCircle, ExternalLink } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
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
import { LOCAL_RUNTIME_URL } from "@/lib/local-runtime-client"

const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434"

type ConnectionMethod = "openwrite" | "ollama" | "manual"

interface OllamaSetupProps {
  loading?: boolean
  onConnect: (config: { apiUrl: string; connectionMethod: ConnectionMethod }) => void
}

export function OllamaSetup({ onConnect, loading }: OllamaSetupProps) {
  const [connectionMethod, setConnectionMethod] = useState<ConnectionMethod>("openwrite")
  const [apiUrl, setApiUrl] = useState(LOCAL_RUNTIME_URL)
  const [testingConnection, setTestingConnection] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<"idle" | "success" | "error">("idle")

  const testConnection = async () => {
    if (!apiUrl) {
      return
    }

    setTestingConnection(true)
    setConnectionStatus("idle")

    try {
      const testPath = connectionMethod === "ollama" ? "/api/tags" : "/health"
      const testUrl = new URL(testPath, apiUrl).toString()

      const response = await fetch(testUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      })

      if (response.ok) {
        setConnectionStatus("success")
        toast.success("连接成功！")
      } else {
        setConnectionStatus("error")
        toast.error(`连接失败：${response.status} ${response.statusText}`)
      }
    } catch (error) {
      setConnectionStatus("error")
      toast.error(`连接失败：${error instanceof Error ? error.message : "未知错误"}`)
    } finally {
      setTestingConnection(false)
    }
  }

  const handleConnect = () => {
    if (!apiUrl) {
      return
    }
    onConnect({ apiUrl: apiUrl.trim(), connectionMethod })
  }

  const guides: Record<ConnectionMethod, string> = {
    openwrite: "在“本地模型”页安装 llama.cpp 并加载模型后，通常会自动连接。也可以在这里手动连接。",
    ollama: "请先启动 Ollama。可以使用本机地址，或填写局域网内的服务地址。",
    manual: "填写兼容 OpenAI 的本地服务地址。对话使用 /v1/chat/completions，测试时检查 /health。",
  }
  const defaults = { openwrite: LOCAL_RUNTIME_URL, ollama: OLLAMA_DEFAULT_URL, manual: "" }

  return (
    <div className="min-w-0 space-y-5">
      <div className="space-y-2">
        <Label htmlFor="connection-method">连接方式</Label>
        <Select
          onValueChange={(value) => {
            const method = value as ConnectionMethod
            setConnectionMethod(method)
            setApiUrl(defaults[method])
            setConnectionStatus("idle")
          }}
          value={connectionMethod}
        >
          <SelectTrigger disabled={loading || testingConnection} id="connection-method">
            <SelectValue placeholder="选择连接方式" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="openwrite">
              <div className="flex items-center gap-2">
                天启写作助手内置服务
                <Badge className="text-xs" variant="secondary">
                  推荐
                </Badge>
              </div>
            </SelectItem>
            <SelectItem value="ollama">已有 Ollama</SelectItem>
            <SelectItem value="manual">手动配置</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-sm leading-6">{guides[connectionMethod]}</p>
      </div>
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="apiUrl">
            {connectionMethod === "openwrite" ? "天启写作助手的本地服务地址" : "本地 API 地址"}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              disabled={loading || testingConnection}
              id="apiUrl"
              onChange={(e) => {
                setApiUrl(e.target.value)
                setConnectionStatus("idle")
              }}
              placeholder={defaults[connectionMethod] || "填写本地服务地址"}
              value={apiUrl}
            />
            <Button
              disabled={!apiUrl.trim() || testingConnection || loading}
              onClick={testConnection}
              type="button"
              variant="outline"
            >
              {testingConnection ? "测试中…" : "测试连接"}
            </Button>
          </div>
          {connectionStatus === "success" && (
            <div className="flex items-center gap-2 text-emerald-700 text-sm dark:text-emerald-300">
              <CheckCircle className="h-4 w-4" />
              连接成功
            </div>
          )}
          {connectionStatus === "error" && (
            <div className="flex items-center gap-2 text-destructive text-sm">
              <AlertCircle className="h-4 w-4" />
              连接失败
            </div>
          )}
          <p className="text-muted-foreground text-sm">
            仅连接受信任的服务，避免将本地地址暴露到公网。
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            disabled={
              !apiUrl.trim() || loading || testingConnection || connectionStatus === "error"
            }
            onClick={handleConnect}
            type="button"
          >
            {loading ? "连接中…" : "连接本地模型"}
          </Button>
          {connectionMethod === "ollama" && (
            <Button
              onClick={() => window.open("https://ollama.com/download", "_blank")}
              type="button"
              variant="outline"
            >
              <ExternalLink className="mr-2 h-4 w-4" />
              下载 Ollama
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
