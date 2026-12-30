import { useQueryClient } from "@tanstack/react-query"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Gauge,
  HardDrive,
  Loader2,
  MemoryStick,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  Square,
  Upload,
  WandSparkles,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { aiProviderQueryKeys, aiProvidersApi } from "@/lib/api/ai-providers"
import {
  calculateModelRecommendation,
  detectBrowserHardware,
  getQuantization,
  type HardwareProfile,
  type LocalModelCatalogEntry,
  loadLocalModelCatalog,
  type RecommendationLevel,
} from "@/lib/local-model-catalog"
import {
  type InstalledLocalModel,
  LOCAL_RUNTIME_URL,
  type LocalAdapter,
  type LocalTask,
  localRuntimeClient,
  type ManagedRuntimeState,
  type TrainingOverview,
  waitForLocalTask,
} from "@/lib/local-runtime-client"

const LINE_BREAK = /\r?\n/
const NVIDIA_GPU = /nvidia/i
const HARDWARE_STORAGE_KEY = "openwrite.local-ai.hardware"
const OLLAMA_URL_STORAGE_KEY = "openwrite.local-ai.ollama-url"
const RUNTIME_MODE_STORAGE_KEY = "openwrite.local-ai.runtime-mode"
const CONTEXT_STORAGE_KEY = "openwrite.local-ai.context-k"
const TRAILING_SLASHES = /\/+$/
const HUGGING_FACE_PREFIX = /^hf\.co\//

type RuntimeMode = "managed" | "ollama"

const LEVEL_META: Record<
  RecommendationLevel,
  { label: string; order: number; badgeClass: string }
> = {
  recommended: {
    label: "推荐",
    order: 0,
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  runnable: {
    label: "可运行",
    order: 1,
    badgeClass: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  },
  slow: {
    label: "较慢",
    order: 2,
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  insufficient: {
    label: "内存不足",
    order: 3,
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  },
  unknown: {
    label: "待检测",
    order: 4,
    badgeClass: "border-muted-foreground/30 bg-muted text-muted-foreground",
  },
}

interface PullState {
  modelId: string
  percent: number
  status: string
}

interface PullProgress {
  percent: number
  status: string
}

function readStoredHardware(): HardwareProfile | null {
  try {
    const stored = localStorage.getItem(HARDWARE_STORAGE_KEY)
    return stored ? (JSON.parse(stored) as HardwareProfile) : null
  } catch {
    return null
  }
}

function normalizeOllamaUrl(value: string): string {
  return value.trim().replace(TRAILING_SLASHES, "")
}

function modelRuntimeName(
  model: Pick<LocalModelCatalogEntry, "ollamaModelPrefix">,
  quantization: string
): string {
  return `${model.ollamaModelPrefix}:${quantization}`
}

function formatNumber(value: number | null): string {
  return value === null ? "未知" : `${value} GB`
}

function catalogSourceLabel(source: "remote" | "cache" | "built-in"): string {
  if (source === "remote") {
    return "在线目录"
  }
  if (source === "cache") {
    return "离线缓存目录"
  }
  return "内置离线目录"
}

async function consumePullStream(
  response: Response,
  onProgress: (progress: PullProgress) => void
): Promise<void> {
  if (!response.body) {
    throw new Error("Ollama 没有返回下载进度")
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of lines) {
      if (!line.trim()) {
        continue
      }
      const event = JSON.parse(line) as {
        completed?: number
        error?: string
        status?: string
        total?: number
      }
      if (event.error) {
        throw new Error(event.error)
      }
      onProgress({
        percent:
          event.total && event.completed
            ? Math.min(100, Math.round((event.completed / event.total) * 100))
            : 0,
        status: event.status ?? "下载中…",
      })
    }
  }
}

export function LocalModelCenter() {
  const queryClient = useQueryClient()
  const [hardware, setHardware] = useState<HardwareProfile>(
    () =>
      readStoredHardware() ?? {
        cpuThreads: navigator.hardwareConcurrency || 0,
        gpuName: "正在检测…",
        ramGb: null,
        source: "browser",
        vramGb: null,
      }
  )
  const [models, setModels] = useState<LocalModelCatalogEntry[]>([])
  const [catalogSource, setCatalogSource] = useState<"remote" | "cache" | "built-in">("built-in")
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(() => {
    const stored = localStorage.getItem(RUNTIME_MODE_STORAGE_KEY)
    return stored === "ollama" ? "ollama" : "managed"
  })
  const [managedConnected, setManagedConnected] = useState(false)
  const [managedRuntime, setManagedRuntime] = useState<ManagedRuntimeState>({
    process: { running: false },
  })
  const [managedModels, setManagedModels] = useState<InstalledLocalModel[]>([])
  const [managedBusy, setManagedBusy] = useState(false)
  const [runtimeTask, setRuntimeTask] = useState<LocalTask | null>(null)
  const [detectingHardware, setDetectingHardware] = useState(false)
  const [contextK, setContextK] = useState(() => {
    const stored = Number(localStorage.getItem(CONTEXT_STORAGE_KEY))
    return [8, 16, 32, 64].includes(stored) ? stored : 16
  })
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [search, setSearch] = useState("")
  const [quantizations, setQuantizations] = useState<Record<string, string>>({})
  const [ollamaUrl, setOllamaUrl] = useState(
    () => localStorage.getItem(OLLAMA_URL_STORAGE_KEY) ?? "http://127.0.0.1:11434"
  )
  const [testingOllama, setTestingOllama] = useState(false)
  const [ollamaConnected, setOllamaConnected] = useState(false)
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [pullState, setPullState] = useState<PullState | null>(null)
  const [customRepo, setCustomRepo] = useState("")
  const [customQuant, setCustomQuant] = useState("Q4_K_M")

  const refreshManaged = useCallback(async (showToast = false) => {
    setManagedBusy(true)
    try {
      const [health, runtime, installed, detected] = await Promise.all([
        localRuntimeClient.health(),
        localRuntimeClient.runtime(),
        localRuntimeClient.models(),
        localRuntimeClient.hardware(),
      ])
      setManagedConnected(health.status === "ok")
      setManagedRuntime(runtime)
      setManagedModels(installed)
      if (readStoredHardware()?.source !== "manual") {
        const next: HardwareProfile = {
          cpuThreads: detected.cpuCount,
          gpuName: detected.gpuName,
          ramGb: detected.memoryGb,
          source: "browser",
          vramGb: detected.vramGb,
        }
        setHardware(next)
        localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(next))
      }
      if (showToast) {
        toast.success("天启写作助手的本地 AI 服务连接正常")
      }
      return true
    } catch (error) {
      setManagedConnected(false)
      if (showToast) {
        toast.error(error instanceof Error ? error.message : "本地 AI 服务连接失败")
      }
      return false
    } finally {
      setManagedBusy(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    loadLocalModelCatalog().then((catalog) => {
      if (!active) {
        return
      }
      setModels(catalog.models)
      setCatalogSource(catalog.source)
      setQuantizations(
        Object.fromEntries(catalog.models.map((model) => [model.id, model.recommendedQuantization]))
      )
    })
    refreshManaged().catch(() => undefined)
    if (!readStoredHardware()) {
      detectBrowserHardware()
        .then((detected) => {
          if (!active) {
            return
          }
          setHardware(detected)
          localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(detected))
        })
        .catch(() => undefined)
    }
    return () => {
      active = false
    }
  }, [refreshManaged])

  const detectHardware = async () => {
    setDetectingHardware(true)
    try {
      if (managedConnected) {
        const detected = await localRuntimeClient.hardware()
        const next: HardwareProfile = {
          cpuThreads: detected.cpuCount,
          gpuName: detected.gpuName,
          ramGb: detected.memoryGb,
          source: "browser",
          vramGb: detected.vramGb,
        }
        setHardware(next)
        localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(next))
      } else {
        const detected = await detectBrowserHardware()
        setHardware(detected)
        localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(detected))
      }
      toast.success("硬件信息已更新")
    } finally {
      setDetectingHardware(false)
    }
  }

  const updateHardware = (patch: Partial<HardwareProfile>) => {
    const next = { ...hardware, ...patch, source: "manual" as const }
    setHardware(next)
    localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(next))
  }

  const rankedModels = useMemo(() => {
    const query = search.trim().toLowerCase()
    return models
      .map((model) => {
        const quantization = quantizations[model.id] ?? model.recommendedQuantization
        return {
          model,
          quantization,
          recommendation: calculateModelRecommendation(model, quantization, contextK, hardware),
        }
      })
      .filter(({ model }) =>
        query
          ? [model.name, model.description, ...model.tags, ...model.capabilities]
              .join(" ")
              .toLowerCase()
              .includes(query)
          : true
      )
      .sort(
        (a, b) =>
          LEVEL_META[a.recommendation.level].order - LEVEL_META[b.recommendation.level].order ||
          a.model.parametersB - b.model.parametersB
      )
  }, [contextK, hardware, models, quantizations, search])

  const testOllama = async (showToast = true) => {
    const baseUrl = normalizeOllamaUrl(ollamaUrl)
    if (!baseUrl) {
      return false
    }
    setTestingOllama(true)
    try {
      const response = await fetch(`${baseUrl}/api/tags`)
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`)
      }
      const result = (await response.json()) as {
        models?: Array<{ model?: string; name?: string }>
      }
      setOllamaModels(
        (result.models ?? []).map((model) => model.model ?? model.name ?? "").filter(Boolean)
      )
      setOllamaConnected(true)
      localStorage.setItem(OLLAMA_URL_STORAGE_KEY, baseUrl)
      if (showToast) {
        toast.success(`Ollama 连接成功，检测到 ${result.models?.length ?? 0} 个模型`)
      }
      return true
    } catch (error) {
      setOllamaConnected(false)
      if (showToast) {
        toast.error(`Ollama 连接失败：${error instanceof Error ? error.message : "未知错误"}`)
      }
      return false
    } finally {
      setTestingOllama(false)
    }
  }

  const followTask = async <T,>(task: LocalTask<T>, modelId: string) => {
    setPullState({ modelId, percent: 0, status: task.message })
    try {
      const completed = await waitForLocalTask<T>(task.id, (current) => {
        setPullState({
          modelId,
          percent: Math.round(current.progress * 100),
          status: current.message,
        })
        if (modelId === "runtime") {
          setRuntimeTask(current)
        }
      })
      return completed
    } finally {
      setPullState(null)
    }
  }

  useEffect(() => {
    if (!managedConnected || runtimeMode !== "managed") {
      return
    }
    let cancelled = false
    const syncBackgroundTasks = async () => {
      const backgroundTasks = await localRuntimeClient.tasks()
      if (cancelled) {
        return
      }
      const active = backgroundTasks.find(
        (task) =>
          ["queued", "running"].includes(task.status) &&
          ["runtime-install", "model-install"].includes(task.kind)
      )
      if (!active) {
        setPullState((current) => (current ? null : current))
        return
      }
      const payload = active.payload as { id?: string } | undefined
      const modelId = active.kind === "runtime-install" ? "runtime" : payload?.id || "model"
      setPullState({
        modelId,
        percent: Math.round(active.progress * 100),
        status: active.message,
      })
      if (active.kind === "runtime-install") {
        setRuntimeTask(active)
      }
    }
    syncBackgroundTasks().catch(() => undefined)
    const timer = setInterval(() => syncBackgroundTasks().catch(() => undefined), 1000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [managedConnected, runtimeMode])

  const installManagedRuntime = async () => {
    setManagedBusy(true)
    try {
      const task = await localRuntimeClient.installRuntime()
      setRuntimeTask(task)
      await followTask(task, "runtime")
      await refreshManaged()
      toast.success("天启写作助手内置的 llama.cpp 已安装")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "运行时安装失败")
    } finally {
      setManagedBusy(false)
    }
  }

  const pullModel = async (
    model: Pick<
      LocalModelCatalogEntry,
      "id" | "name" | "sourceRepo" | "trainingBaseId" | "ollamaModelPrefix"
    >,
    quantization: string
  ) => {
    if (pullState) {
      toast.info("已有下载或启动任务，请等待完成")
      return
    }
    try {
      if (runtimeMode === "managed") {
        const task = await localRuntimeClient.installModel({
          baseModelId: model.trainingBaseId,
          contextLength: contextK * 1024,
          id: model.id,
          name: model.name,
          quantization,
          repository: model.sourceRepo,
        })
        await followTask(task, model.id)
        await refreshManaged()
        toast.success("GGUF 模型已下载")
        return
      }
      const baseUrl = normalizeOllamaUrl(ollamaUrl)
      const runtimeName = modelRuntimeName(model, quantization)
      setPullState({ modelId: model.id, percent: 0, status: "正在连接 Ollama…" })
      const response = await fetch(`${baseUrl}/api/pull`, {
        body: JSON.stringify({ model: runtimeName, stream: true }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      })
      if (!response.ok) {
        throw new Error((await response.text()) || response.statusText)
      }
      await consumePullStream(response, ({ percent, status }) =>
        setPullState({ modelId: model.id, percent, status })
      )
      await testOllama(false)
      toast.success("模型已安装到 Ollama")
    } catch (error) {
      toast.error(`模型安装失败：${error instanceof Error ? error.message : "未知错误"}`)
    } finally {
      setPullState(null)
    }
  }

  const startManagedModel = async (modelId: string) => {
    try {
      const task = await localRuntimeClient.startRuntime({
        contextLength: contextK * 1024,
        modelId,
      })
      await followTask(task, modelId)
      await refreshManaged()
      try {
        const providers = await aiProvidersApi.list()
        const existing = providers.find((provider) => provider.provider === "ollama")
        const providerConfig = {
          apiUrl: LOCAL_RUNTIME_URL,
          connectionMethod: "openwrite-managed",
          defaultModel: modelId,
        }
        if (existing) {
          await aiProvidersApi.update(existing.id, {
            isActive: true,
            keyLabel: "天启写作助手 本地模型",
            providerConfig,
            supportedModels: [modelId],
          })
        } else {
          await aiProvidersApi.create({
            apiKey: "",
            apiUrl: LOCAL_RUNTIME_URL,
            configuration: { connectionMethod: "openwrite-managed" },
            keyLabel: "天启写作助手 本地模型",
            provider: "ollama",
            providerConfig: { defaultModel: modelId },
            supportedModels: [modelId],
          })
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: aiProviderQueryKeys.list }),
          queryClient.invalidateQueries({ queryKey: aiProviderQueryKeys.models }),
        ])
        toast.success("本地模型已启动，并已加入写作模型列表")
      } catch {
        toast.warning("本地模型已启动，但未能更新写作模型列表。请检查 AI 服务。")
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "模型启动失败")
    }
  }

  const stopManagedModel = async () => {
    try {
      await localRuntimeClient.stopRuntime()
      await refreshManaged()
      toast.success("本地模型已停止")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "停止模型失败")
    }
  }

  const copyCommand = async (model: LocalModelCatalogEntry, quantization: string) => {
    const command = `ollama run ${modelRuntimeName(model, quantization)}`
    await navigator.clipboard.writeText(command)
    toast.success("Ollama 命令已复制")
  }

  const setMode = (value: RuntimeMode) => {
    setRuntimeMode(value)
    localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, value)
  }

  return (
    <div className="space-y-6">
      <Tabs className="min-w-0 gap-5" defaultValue="models">
        <TabsList
          aria-label="本地模型工具"
          className="grid h-auto w-full @md/prefs:grid-cols-4 grid-cols-2 gap-1 rounded-2xl p-1 [&_button]:h-9 [&_button]:min-w-0 [&_button]:rounded-xl [&_button]:px-1 [&_button]:data-[state=active]:shadow-sm"
        >
          <TabsTrigger value="models">写作模型</TabsTrigger>
          <TabsTrigger value="adapters">适配器</TabsTrigger>
          <TabsTrigger value="training">LoRA 训练</TabsTrigger>
          <TabsTrigger value="hardware">硬件检测</TabsTrigger>
        </TabsList>

        <TabsContent className="min-w-0 space-y-6" value="models">
          <RuntimeConnectionCard
            managedBusy={managedBusy}
            managedConnected={managedConnected}
            managedModels={managedModels.length}
            managedRuntime={managedRuntime}
            ollamaConnected={ollamaConnected}
            ollamaModels={ollamaModels.length}
            ollamaUrl={ollamaUrl}
            onInstallManaged={installManagedRuntime}
            onRefreshManaged={() => refreshManaged(true)}
            onTestOllama={() => testOllama()}
            runtimeMode={runtimeMode}
            runtimeTask={runtimeTask}
            setMode={setMode}
            setOllamaUrl={(value) => {
              setOllamaUrl(value)
              setOllamaConnected(false)
            }}
            testingOllama={testingOllama}
          />

          <Card className="min-w-0 gap-4 border-0 bg-transparent py-0 shadow-none">
            <CardHeader className="gap-4 px-0">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-lg">模型目录</CardTitle>
                  <CardDescription className="mt-1">
                    按本机配置排序，调整量化精度和上下文长度可更新推荐。
                  </CardDescription>
                </div>
                <Badge variant="outline">{catalogSourceLabel(catalogSource)}</Badge>
              </div>
              <div className="grid @xl/prefs:grid-cols-[minmax(0,1fr)_150px_auto] gap-2">
                <div className="relative">
                  <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="搜索模型"
                    className="pl-9"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="搜索模型、能力或标签"
                    value={search}
                  />
                </div>
                <Select
                  onValueChange={(value) => {
                    const next = Number(value)
                    setContextK(next)
                    localStorage.setItem(CONTEXT_STORAGE_KEY, String(next))
                  }}
                  value={String(contextK)}
                >
                  <SelectTrigger aria-label="上下文长度">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
                    {[8, 16, 32, 64].map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value}K 上下文
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex min-h-10 items-center gap-2 px-2">
                  <Switch
                    aria-label="高级模式"
                    checked={showAdvanced}
                    onCheckedChange={setShowAdvanced}
                  />
                  <span className="whitespace-nowrap text-sm">高级模式</span>
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid @2xl/prefs:grid-cols-2 grid-cols-1 gap-4 px-0">
              {rankedModels.length === 0 && search.trim() && (
                <p className="col-span-full rounded-2xl bg-muted p-5 text-center text-muted-foreground text-sm">
                  没有找到匹配的模型，试试其他关键词。
                </p>
              )}
              {rankedModels.map(
                // Each card intentionally derives independent install, run, fallback, and progress states.
                // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Model card state is explicit UI orchestration.
                ({ model, quantization, recommendation }) => {
                  const level = LEVEL_META[recommendation.level]
                  const runtimeName = modelRuntimeName(model, quantization)
                  const managedInstallation = managedModels.find(
                    (item) => item.id === model.id && item.quantization === quantization
                  )
                  const installed =
                    runtimeMode === "managed"
                      ? Boolean(managedInstallation)
                      : ollamaModels.some(
                          (name) => name.toLowerCase() === runtimeName.toLowerCase()
                        )
                  const running =
                    managedRuntime.process.running && managedRuntime.process.modelId === model.id
                  const isPulling = pullState?.modelId === model.id
                  const selectedQuantization = getQuantization(model, quantization)
                  const DownloadIcon = installed ? Check : Download
                  const installLabel =
                    recommendation.level === "insufficient" ? "仍要安装" : "下载模型"
                  return (
                    <Card
                      className="min-w-0 gap-4 rounded-3xl border-0 bg-muted py-5 shadow-none"
                      key={model.id}
                    >
                      <CardHeader className="gap-3 px-4 sm:px-5">
                        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <CardTitle className="text-lg">{model.name}</CardTitle>
                            <CardDescription>{model.parametersB}B 参数</CardDescription>
                          </div>
                          <Badge className={level.badgeClass} variant="outline">
                            {level.label}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground text-sm leading-relaxed">
                          {model.description}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {model.tags.map((tag) => (
                            <Badge className="bg-background" key={tag} variant="secondary">
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      </CardHeader>
                      <CardContent className="flex min-w-0 flex-1 flex-col gap-3 px-4 sm:px-5">
                        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-background p-3 text-sm">
                          <span className="text-muted-foreground">预计显存</span>
                          <span className="text-right font-medium">
                            {recommendation.requiredVramGb} GB
                          </span>
                          <span className="text-muted-foreground">预计内存</span>
                          <span className="text-right font-medium">
                            {recommendation.requiredRamGb} GB
                          </span>
                          <span className="text-muted-foreground">模型文件</span>
                          <span className="text-right font-medium">
                            {selectedQuantization.sizeGb} GB
                          </span>
                        </div>
                        <p className="text-muted-foreground text-xs leading-relaxed">
                          {recommendation.reason}
                        </p>
                        <div className="space-y-2">
                          <Label htmlFor={`quant-${model.id}`}>量化精度</Label>
                          <Select
                            onValueChange={(value) =>
                              setQuantizations((current) => ({ ...current, [model.id]: value }))
                            }
                            value={quantization}
                          >
                            <SelectTrigger id={`quant-${model.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
                              {model.quantizations.map((option) => (
                                <SelectItem key={option.id} value={option.id}>
                                  {option.label} · {option.sizeGb} GB · {option.quality}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {showAdvanced && (
                          <div className="space-y-2 rounded-md border border-dashed p-3 text-xs">
                            <div className="flex justify-between gap-3">
                              <span className="text-muted-foreground">模型来源</span>
                              <code className="break-all text-right">{model.sourceRepo}</code>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-muted-foreground">最大上下文</span>
                              <span>{model.contextWindowK}K</span>
                            </div>
                            <div className="flex justify-between gap-3">
                              <span className="text-muted-foreground">训练兼容</span>
                              <span>{model.trainingBaseId ?? "仅推理"}</span>
                            </div>
                          </div>
                        )}
                        {isPulling && pullState && (
                          <div className="space-y-2">
                            <div className="flex justify-between text-xs">
                              <span>{pullState.status}</span>
                              <span>{pullState.percent || "—"}%</span>
                            </div>
                            <Progress value={pullState.percent} />
                          </div>
                        )}
                        <div className="mt-auto flex flex-wrap gap-2">
                          <Button
                            disabled={Boolean(pullState) || installed}
                            onClick={() => pullModel(model, quantization)}
                          >
                            {isPulling ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <DownloadIcon className="size-4" />
                            )}
                            {installed ? "已安装" : installLabel}
                          </Button>
                          {runtimeMode === "managed" && installed && (
                            <Button
                              disabled={Boolean(pullState)}
                              onClick={() =>
                                running ? stopManagedModel() : startManagedModel(model.id)
                              }
                              variant={running ? "destructive" : "outline"}
                            >
                              {running ? (
                                <Square className="size-4" />
                              ) : (
                                <Play className="size-4" />
                              )}
                              {running ? "停止" : "加载模型"}
                            </Button>
                          )}
                          {runtimeMode === "ollama" && (
                            <Button
                              onClick={() => copyCommand(model, quantization)}
                              variant="outline"
                            >
                              <Copy className="size-4" />
                              复制命令
                            </Button>
                          )}
                          <Button
                            onClick={() =>
                              window.open(`https://huggingface.co/${model.sourceRepo}`, "_blank")
                            }
                            size="icon"
                            title="查看模型来源"
                            variant="ghost"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )
                }
              )}
            </CardContent>
          </Card>

          <CustomModelCard
            busy={Boolean(pullState)}
            customQuant={customQuant}
            customRepo={customRepo}
            onInstall={() => {
              const repository = customRepo.trim().replace(HUGGING_FACE_PREFIX, "")
              const id = `custom-${repository}-${customQuant}`.replace(/[^a-zA-Z0-9_-]+/g, "-")
              pullModel(
                {
                  id,
                  name: repository,
                  sourceRepo: repository,
                  ollamaModelPrefix: `hf.co/${repository}`,
                },
                customQuant.trim()
              ).catch(() => undefined)
            }}
            runtimeMode={runtimeMode}
            setCustomQuant={setCustomQuant}
            setCustomRepo={setCustomRepo}
          />
        </TabsContent>

        <TabsContent className="min-w-0" value="adapters">
          <AdapterPanel connected={managedConnected} />
        </TabsContent>

        <TabsContent className="min-w-0" value="training">
          <TrainingPanel connected={managedConnected} hardware={hardware} />
        </TabsContent>

        <TabsContent className="min-w-0 space-y-6" value="hardware">
          <HardwareCard
            detecting={detectingHardware}
            hardware={hardware}
            onDetect={() => detectHardware()}
            updateHardware={updateHardware}
          />
          <Alert>
            <Gauge className="h-4 w-4" />
            <AlertTitle>本地服务检测更准确</AlertTitle>
            <AlertDescription>
              天启写作助手的本地服务会读取系统显卡和显存。服务不可用时由浏览器估算。你手动校准的数值始终优先。
            </AlertDescription>
          </Alert>
        </TabsContent>
      </Tabs>
    </div>
  )
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The two runtime modes share one comparison card.
function RuntimeConnectionCard({
  managedBusy,
  managedConnected,
  managedModels,
  managedRuntime,
  ollamaConnected,
  ollamaModels,
  ollamaUrl,
  onInstallManaged,
  onRefreshManaged,
  onTestOllama,
  runtimeMode,
  runtimeTask,
  setMode,
  setOllamaUrl,
  testingOllama,
}: {
  managedBusy: boolean
  managedConnected: boolean
  managedModels: number
  managedRuntime: ManagedRuntimeState
  ollamaConnected: boolean
  ollamaModels: number
  ollamaUrl: string
  onInstallManaged: () => void
  onRefreshManaged: () => void
  onTestOllama: () => void
  runtimeMode: RuntimeMode
  runtimeTask: LocalTask | null
  setMode: (mode: RuntimeMode) => void
  setOllamaUrl: (value: string) => void
  testingOllama: boolean
}) {
  const offlineLabel = managedBusy ? "检测中…" : "本地服务未连接"
  return (
    <Card className="min-w-0 gap-4 rounded-3xl border-0 bg-muted py-5 shadow-none">
      <CardHeader className="px-4 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Server className="size-5 text-primary" />
              运行方式
            </CardTitle>
          </div>
          <Select onValueChange={(value) => setMode(value as RuntimeMode)} value={runtimeMode}>
            <SelectTrigger aria-label="运行方式" className="@md/prefs:w-56 w-full max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
              <SelectItem value="managed">内置 llama.cpp</SelectItem>
              <SelectItem value="ollama">Ollama 兼容模式</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4 sm:px-5">
        {runtimeMode === "managed" ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl bg-background p-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 font-medium text-sm">
                  <Badge
                    className={managedConnected ? "bg-emerald-600 text-white" : ""}
                    variant={managedConnected ? "default" : "secondary"}
                  >
                    {managedConnected ? "本地服务在线" : offlineLabel}
                  </Badge>
                  {managedConnected &&
                    (managedRuntime.installation
                      ? `${managedRuntime.installation.version} · ${managedRuntime.installation.backend.toUpperCase()}`
                      : "尚未安装 llama.cpp")}
                </div>
                {managedConnected && (
                  <p className="mt-2 text-muted-foreground text-sm">
                    已下载 {managedModels} 个模型
                    {managedRuntime.process.running
                      ? ` · 正在运行 ${managedRuntime.process.modelId}`
                      : ""}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={managedBusy} onClick={onRefreshManaged} variant="outline">
                  <RefreshCw className="size-4" />
                  检测服务
                </Button>
                <Button
                  disabled={
                    !managedConnected || managedBusy || Boolean(managedRuntime.installation)
                  }
                  onClick={onInstallManaged}
                >
                  {managedBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Download className="size-4" />
                  )}
                  {managedRuntime.installation ? "运行时已安装" : "安装 llama.cpp"}
                </Button>
              </div>
            </div>
            {runtimeTask && ["queued", "running"].includes(runtimeTask.status) && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs">
                  <span>{runtimeTask.message}</span>
                  <span>{Math.round(runtimeTask.progress * 100)}%</span>
                </div>
                <Progress value={runtimeTask.progress * 100} />
              </div>
            )}
            {!(managedConnected || managedBusy) && (
              <p className="text-muted-foreground text-sm leading-6">
                请启动本地服务后点击“检测服务”，或切换到已安装的 Ollama。
              </p>
            )}
          </>
        ) : (
          <div className="grid @xl/prefs:grid-cols-[minmax(0,1fr)_auto_auto] gap-3">
            <Input
              aria-label="Ollama 地址"
              onChange={(event) => setOllamaUrl(event.target.value)}
              value={ollamaUrl}
            />
            <Button
              disabled={!ollamaUrl.trim() || testingOllama}
              onClick={onTestOllama}
              variant="outline"
            >
              {testingOllama ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              {ollamaConnected ? `已连接 · ${ollamaModels}` : "测试连接"}
            </Button>
            <Button
              onClick={() => window.open("https://ollama.com/download", "_blank")}
              variant="outline"
            >
              <ExternalLink className="size-4" />
              安装 Ollama
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function CustomModelCard({
  busy,
  customQuant,
  customRepo,
  onInstall,
  runtimeMode,
  setCustomQuant,
  setCustomRepo,
}: {
  busy: boolean
  customQuant: string
  customRepo: string
  onInstall: () => void
  runtimeMode: RuntimeMode
  setCustomQuant: (value: string) => void
  setCustomRepo: (value: string) => void
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <SlidersHorizontal className="h-5 w-5" />从 Hugging Face 添加模型
        </CardTitle>
        <CardDescription>
          {runtimeMode === "managed"
            ? "由天启写作助手直接下载 GGUF，不经过 Ollama。"
            : "填写仓库 ID 和量化标签后交给 Ollama。"}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid @xl/prefs:grid-cols-[minmax(0,1fr)_130px_auto] gap-3">
        <Input
          aria-label="模型仓库"
          onChange={(event) => setCustomRepo(event.target.value)}
          placeholder="owner/model-GGUF"
          value={customRepo}
        />
        <Input
          aria-label="量化标签"
          onChange={(event) => setCustomQuant(event.target.value)}
          placeholder="Q4_K_M"
          value={customQuant}
        />
        <Button
          disabled={
            !(customRepo.trim().replace(HUGGING_FACE_PREFIX, "") && customQuant.trim()) || busy
          }
          onClick={onInstall}
        >
          <Download className="size-4" />
          安装
        </Button>
      </CardContent>
    </Card>
  )
}

function AdapterPanel({ connected }: { connected: boolean }) {
  const [adapters, setAdapters] = useState<LocalAdapter[]>([])
  const [loading, setLoading] = useState(false)
  const refresh = useCallback(async () => {
    if (!connected) {
      return
    }
    setLoading(true)
    try {
      setAdapters(await localRuntimeClient.adapters())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取适配器失败")
    } finally {
      setLoading(false)
    }
  }, [connected])
  useEffect(() => {
    refresh().catch(() => undefined)
  }, [refresh])

  const update = async (adapterId: string, patch: Partial<LocalAdapter>) => {
    try {
      await localRuntimeClient.updateAdapter(adapterId, patch)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "更新适配器失败")
    }
  }

  return (
    <div className="space-y-6">
      <Alert>
        <WandSparkles className="h-4 w-4" />
        <AlertTitle>写作适配器是 LoRA 权重</AlertTitle>
        <AlertDescription>
          它不会替换基座模型，而是在推理时叠加题材、文风或人物对话能力。适配器必须与训练时的基座家族一致。
        </AlertDescription>
      </Alert>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between">
          <div>
            <CardTitle>已安装适配器</CardTitle>
            <CardDescription className="mt-1">启用后，加载兼容模型时自动挂载。</CardDescription>
          </div>
          <Button disabled={!connected || loading} onClick={refresh} variant="outline">
            <RefreshCw className="size-4" />
            刷新
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {adapters.length === 0 ? (
            <div className="rounded-xl bg-muted px-4 py-10 text-center text-muted-foreground text-sm">
              暂无适配器。可在“LoRA 训练”中训练自己的写作风格。
            </div>
          ) : (
            adapters.map((adapter) => (
              <div
                className="grid @2xl/prefs:grid-cols-[minmax(0,1fr)_150px_auto_auto] @2xl/prefs:items-center gap-4 rounded-lg border p-4"
                key={adapter.id}
              >
                <div>
                  <div className="font-medium">{adapter.name}</div>
                  <div className="mt-1 text-muted-foreground text-xs">
                    基座：{adapter.baseModelId} · {adapter.projectId ? "项目专用" : "私人"}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">权重 {adapter.weight.toFixed(1)}</Label>
                  <Input
                    max="2"
                    min="0"
                    onChange={async (event) =>
                      update(adapter.id, { weight: Number(event.target.value) })
                    }
                    step="0.1"
                    type="range"
                    value={adapter.weight}
                  />
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={adapter.enabled}
                    onCheckedChange={async (value) => update(adapter.id, { enabled: value })}
                  />
                  启用
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <Switch
                    checked={adapter.defaultForWriting}
                    onCheckedChange={async (value) =>
                      update(adapter.id, { defaultForWriting: value })
                    }
                  />
                  默认写作
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}

async function recordsFromFile(file: File) {
  const text = await file.text()
  if (file.name.toLowerCase().endsWith(".jsonl")) {
    return text
      .split(LINE_BREAK)
      .filter(Boolean)
      .map((line, index) => {
        const item = JSON.parse(line) as { input?: string; instruction?: string; output?: string }
        return {
          input: item.input || "",
          instruction: item.instruction || "模仿样本的叙事风格续写小说正文。",
          output: item.output || "",
          source: `${file.name}:${index + 1}`,
        }
      })
  }
  const normalized = text.replace(/\r\n/g, "\n").trim()
  const sections = normalized.split(/(?=^#{1,3}\s+|^第[零一二三四五六七八九十百千万\d]+章)/gm)
  const chunks: string[] = []
  for (const section of sections.length > 1 ? sections : [normalized]) {
    for (let offset = 0; offset < section.length; offset += 3500) {
      const chunk = section.slice(offset, offset + 4500).trim()
      if (chunk.length >= 100) {
        chunks.push(chunk)
      }
    }
  }
  return chunks.map((output, index) => ({
    input: "",
    instruction: "根据既定设定和前文连续性，创作同一风格的小说正文。",
    output,
    source: `${file.name}:${index + 1}`,
  }))
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: This panel coordinates the two related table views and their compact creation dialogs.
function TrainingPanel({ connected, hardware }: { connected: boolean; hardware: HardwareProfile }) {
  const [overview, setOverview] = useState<TrainingOverview | null>(null)
  const [loading, setLoading] = useState(false)
  const [environmentTask, setEnvironmentTask] = useState<LocalTask | null>(null)
  const [datasetDialogOpen, setDatasetDialogOpen] = useState(false)
  const [trainingDialogOpen, setTrainingDialogOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [datasetName, setDatasetName] = useState("")
  const [rightsConfirmed, setRightsConfirmed] = useState(false)
  const [datasetId, setDatasetId] = useState("")
  const [baseModelId, setBaseModelId] = useState("qwen3-4b")
  const [adapterName, setAdapterName] = useState("我的写作适配器")

  const refresh = useCallback(async () => {
    if (!connected) {
      return
    }
    setLoading(true)
    try {
      const next = await localRuntimeClient.training()
      setOverview(next)
      setDatasetId((current) => current || next.datasets[0]?.id || "")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "读取训练状态失败")
    } finally {
      setLoading(false)
    }
  }, [connected])

  useEffect(() => {
    refresh().catch(() => undefined)
  }, [refresh])

  useEffect(() => {
    if (!connected) {
      return
    }
    let cancelled = false
    const sync = async () => {
      const [task] = await localRuntimeClient.tasks({ kind: "training-environment" })
      if (!cancelled && task && ["queued", "running"].includes(task.status)) {
        setEnvironmentTask(task)
      }
    }
    sync().catch(() => undefined)
    const hasActiveJob = overview?.jobs.some((job) =>
      ["queued", "preparing", "running", "converting", "cancelling"].includes(job.status)
    )
    const hasEnvironmentTask =
      environmentTask && ["queued", "running"].includes(environmentTask.status)
    if (!(hasActiveJob || hasEnvironmentTask)) {
      return () => {
        cancelled = true
      }
    }
    const timer = setInterval(() => {
      sync().catch(() => undefined)
      refresh().catch(() => undefined)
    }, 1200)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [connected, environmentTask, overview?.jobs, refresh])

  const installEnvironment = async () => {
    try {
      const task = await localRuntimeClient.installTrainingEnvironment()
      setEnvironmentTask(task)
      await waitForLocalTask(task.id, setEnvironmentTask)
      await refresh()
      toast.success("QLoRA 训练环境已安装")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "训练环境安装失败")
    }
  }

  const createDataset = async () => {
    if (!file) {
      toast.error("请选择 TXT、MD 或 JSONL 文件")
      return
    }
    try {
      const records = await recordsFromFile(file)
      const dataset = await localRuntimeClient.createDataset({
        name: datasetName || file.name,
        records,
        rightsConfirmed,
        sourceName: file.name,
      })
      setDatasetId(dataset.id)
      setDatasetDialogOpen(false)
      setDatasetName("")
      setFile(null)
      setRightsConfirmed(false)
      await refresh()
      toast.success(`训练集已创建，共 ${dataset.sampleCount} 条样本`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建训练集失败")
    }
  }

  const startTraining = async () => {
    try {
      await localRuntimeClient.createTrainingJob({ baseModelId, datasetId, name: adapterName })
      setTrainingDialogOpen(false)
      await refresh()
      toast.success("训练任务已进入本地后台，关闭或刷新页面不会影响训练")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "训练任务创建失败")
    }
  }

  const runTrainingAction = async (jobId: string, action: "cancel" | "pause" | "resume") => {
    try {
      await localRuntimeClient.trainingAction(jobId, action)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "训练任务操作失败")
    }
  }

  const trainingCapable = (hardware.vramGb ?? 0) >= 8 && NVIDIA_GPU.test(hardware.gpuName)
  const selectedTrainingModel = overview?.models[baseModelId]
  const trainingOverBudget =
    selectedTrainingModel && (hardware.vramGb ?? 0) < selectedTrainingModel.minVramGb
  const statusLabel: Record<string, string> = {
    cancelled: "已取消",
    cancelling: "正在取消",
    completed: "已完成",
    converting: "正在生成适配器",
    failed: "失败",
    paused: "已暂停",
    preparing: "准备环境",
    queued: "排队中",
    running: "训练中",
  }

  return (
    <div className="space-y-6">
      <Alert className={trainingCapable ? "border-amber-500/50 bg-amber-500/5" : ""}>
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>LoRA 训练 Beta</AlertTitle>
        <AlertDescription>
          首次训练会安装隔离环境并下载原始基座。检测到 {hardware.gpuName} /{" "}
          {formatNumber(hardware.vramGb)}； 16GB 显存优先选择 8B，14B 建议 24GB
          以上。数据、检查点和成品只保存在本机。
        </AlertDescription>
      </Alert>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 font-medium">
              <Badge variant={overview?.environment.ready ? "default" : "secondary"}>
                {overview?.environment.ready ? "训练环境已就绪" : "训练环境未安装"}
              </Badge>
              <span className="text-muted-foreground text-sm">Python 3.11 · CUDA QLoRA</span>
            </div>
            <p className="mt-2 break-all text-muted-foreground text-xs">
              {environmentTask && ["queued", "running"].includes(environmentTask.status)
                ? environmentTask.message
                : overview?.environment.pythonPath || "等待本地服务返回环境目录"}
            </p>
          </div>
          <Button
            disabled={
              !(connected && trainingCapable) ||
              overview?.environment.ready ||
              Boolean(environmentTask && ["queued", "running"].includes(environmentTask.status))
            }
            onClick={installEnvironment}
          >
            {environmentTask && ["queued", "running"].includes(environmentTask.status) ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {overview?.environment.ready ? "环境已安装" : "安装训练环境"}
          </Button>
        </CardContent>
        {environmentTask && ["queued", "running"].includes(environmentTask.status) && (
          <div className="px-6 pb-6">
            <Progress value={environmentTask.progress * 100} />
          </div>
        )}
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle>训练数据集</CardTitle>
            <CardDescription className="mt-1">
              从自己的小说、章节或 JSONL 制作训练/验证集。
            </CardDescription>
          </div>
          <Button onClick={() => setDatasetDialogOpen(true)} variant="outline">
            <Upload className="size-4" />
            创建数据集
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">名称</TableHead>
                  <TableHead>样本</TableHead>
                  <TableHead>训练 / 验证</TableHead>
                  <TableHead>平均长度</TableHead>
                  <TableHead>权利确认</TableHead>
                  <TableHead className="pr-4 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview?.datasets.length ? (
                  overview.datasets.map((dataset) => (
                    <TableRow
                      data-state={datasetId === dataset.id ? "selected" : undefined}
                      key={dataset.id}
                    >
                      <TableCell className="pl-4">
                        <div className="font-medium">{dataset.name}</div>
                        <div className="max-w-60 truncate text-muted-foreground text-xs">
                          {dataset.sourceName || "本地训练文本"}
                        </div>
                      </TableCell>
                      <TableCell>{dataset.sampleCount}</TableCell>
                      <TableCell>
                        {dataset.trainCount} / {dataset.evalCount}
                      </TableCell>
                      <TableCell>{dataset.averageLength || "—"} 字</TableCell>
                      <TableCell>
                        <Badge
                          className="border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                          variant="outline"
                        >
                          <Check className="mr-1 h-3 w-3" /> 已确认
                        </Badge>
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <Button
                          onClick={() => setDatasetId(dataset.id)}
                          size="sm"
                          variant={datasetId === dataset.id ? "default" : "outline"}
                        >
                          {datasetId === dataset.id ? "已选择" : "用于训练"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell className="h-40 text-center text-muted-foreground" colSpan={6}>
                      暂无训练数据。点击右上角“创建数据集”导入自己的小说文本。
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle>训练任务</CardTitle>
            <CardDescription className="mt-1">
              任务由本地后台持有，刷新训练页面不会停止进程。
            </CardDescription>
          </div>
          <Button
            disabled={!(overview?.environment.ready && overview.datasets.length)}
            onClick={() => setTrainingDialogOpen(true)}
          >
            <Play className="size-4" />
            开始训练
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="pl-4">任务</TableHead>
                  <TableHead>基座</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead className="min-w-52">进度</TableHead>
                  <TableHead className="pr-4 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview?.jobs.length ? (
                  overview.jobs.map((job) => (
                    <TableRow key={job.id}>
                      <TableCell className="pl-4">
                        <div className="font-medium">{job.name}</div>
                        {job.error && (
                          <div className="max-w-72 truncate text-destructive text-xs">
                            {job.error}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {overview.models[job.baseModelId]?.label || job.baseModelId}
                      </TableCell>
                      <TableCell>
                        <Badge variant={job.status === "completed" ? "default" : "secondary"}>
                          {statusLabel[job.status] || job.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Progress className="w-36" value={job.progress * 100} />
                          <span className="w-10 text-right text-xs">
                            {Math.round(job.progress * 100)}%
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        <div className="flex justify-end gap-2">
                          {job.status === "running" && (
                            <Button
                              onClick={() => runTrainingAction(job.id, "pause")}
                              size="sm"
                              variant="outline"
                            >
                              <Pause className="mr-1 h-3.5 w-3.5" /> 暂停
                            </Button>
                          )}
                          {job.status === "paused" && (
                            <Button
                              onClick={() => runTrainingAction(job.id, "resume")}
                              size="sm"
                              variant="outline"
                            >
                              <Play className="mr-1 h-3.5 w-3.5" /> 继续
                            </Button>
                          )}
                          {["queued", "preparing", "running", "paused"].includes(job.status) && (
                            <Button
                              onClick={() => runTrainingAction(job.id, "cancel")}
                              size="sm"
                              variant="destructive"
                            >
                              <Square className="mr-1 h-3.5 w-3.5" /> 取消
                            </Button>
                          )}
                          {!["queued", "preparing", "running", "paused"].includes(job.status) && (
                            <span className="text-muted-foreground text-xs">
                              {new Date(job.createdAt).toLocaleString("zh-CN")}
                            </span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell className="h-40 text-center text-muted-foreground" colSpan={5}>
                      暂无训练任务。准备数据集和环境后即可开始 LoRA 训练。
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog onOpenChange={setDatasetDialogOpen} open={datasetDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl [overflow-wrap:anywhere] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>创建训练数据集</DialogTitle>
            <DialogDescription>
              支持 TXT、Markdown 和 instruction/input/output JSONL，文件不会上传云端。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="dataset-name">名称</Label>
              <Input
                id="dataset-name"
                onChange={(event) => setDatasetName(event.target.value)}
                placeholder="例如：我的玄幻叙事样本"
                value={datasetName}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dataset-file">本地文本</Label>
              <Input
                accept=".txt,.md,.jsonl"
                id="dataset-file"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                type="file"
              />
            </div>
            <label
              className="flex items-start gap-3 rounded-lg border p-3 text-sm"
              htmlFor="dataset-rights-confirmed"
            >
              <Checkbox
                checked={rightsConfirmed}
                id="dataset-rights-confirmed"
                onCheckedChange={(value) => setRightsConfirmed(value === true)}
              />
              <span>我确认拥有这些文本的训练使用权，并理解模型可能学习其中的写作特征。</span>
            </label>
          </div>
          <DialogFooter>
            <Button onClick={() => setDatasetDialogOpen(false)} variant="outline">
              取消
            </Button>
            <Button disabled={!(connected && file && rightsConfirmed)} onClick={createDataset}>
              <Upload className="size-4" /> 创建数据集
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setTrainingDialogOpen} open={trainingDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-3xl [overflow-wrap:anywhere] [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>开始 LoRA 训练</DialogTitle>
            <DialogDescription>
              选择数据集和基座模型，训练完成后会自动生成写作适配器。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>训练数据集</Label>
              <Select onValueChange={setDatasetId} value={datasetId}>
                <SelectTrigger>
                  <SelectValue placeholder="选择训练集" />
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
                  {overview?.datasets.map((dataset) => (
                    <SelectItem key={dataset.id} value={dataset.id}>
                      {dataset.name} · {dataset.sampleCount} 条
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>基座模型</Label>
              <Select onValueChange={setBaseModelId} value={baseModelId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
                  {Object.entries(overview?.models ?? {}).map(([id, model]) => (
                    <SelectItem key={id} value={id}>
                      {model.label} · 建议 {model.minVramGb}GB 显存
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="adapter-name">适配器名称</Label>
              <Input
                id="adapter-name"
                onChange={(event) => setAdapterName(event.target.value)}
                value={adapterName}
              />
            </div>
            {trainingOverBudget && selectedTrainingModel ? (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>显存低于建议值，仍允许尝试</AlertTitle>
                <AlertDescription>
                  {selectedTrainingModel.label} 建议 {selectedTrainingModel.minVramGb}GB，当前为{" "}
                  {formatNumber(hardware.vramGb)}；可能较慢或显存不足。
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
          <DialogFooter>
            <Button onClick={() => setTrainingDialogOpen(false)} variant="outline">
              取消
            </Button>
            <Button
              disabled={!(datasetId && overview?.environment.ready) || loading}
              onClick={startTraining}
            >
              <WandSparkles className="size-4" /> 开始训练
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function HardwareCard({
  detecting,
  hardware,
  onDetect,
  updateHardware,
}: {
  detecting: boolean
  hardware: HardwareProfile
  onDetect: () => void
  updateHardware: (patch: Partial<HardwareProfile>) => void
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>这台电脑</CardTitle>
            <CardDescription className="mt-1">
              检测结果会影响推荐顺序，你也可以手动校准。
            </CardDescription>
          </div>
          <Button disabled={detecting} onClick={onDetect} variant="outline">
            {detecting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            重新检测
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Cpu className="h-4 w-4" />
              显卡
            </div>
            <p className="mt-2 break-words font-medium">{hardware.gpuName}</p>
          </div>
          <div className="rounded-lg border p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <MemoryStick className="h-4 w-4" />
              显存
            </div>
            <p className="mt-2 font-medium">{formatNumber(hardware.vramGb)}</p>
          </div>
          <div className="rounded-lg border p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <HardDrive className="h-4 w-4" />
              CPU / 内存
            </div>
            <p className="mt-2 font-medium">
              {hardware.cpuThreads || "未知"} 线程 · {formatNumber(hardware.ramGb)}
            </p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="manual-vram">校准显存（GB）</Label>
            <Input
              id="manual-vram"
              min="0"
              onChange={(event) =>
                updateHardware({
                  vramGb: event.target.value === "" ? null : Number(event.target.value),
                })
              }
              step="0.5"
              type="number"
              value={hardware.vramGb ?? ""}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="manual-ram">校准内存（GB）</Label>
            <Input
              id="manual-ram"
              min="0"
              onChange={(event) =>
                updateHardware({
                  ramGb: event.target.value === "" ? null : Number(event.target.value),
                })
              }
              step="1"
              type="number"
              value={hardware.ramGb ?? ""}
            />
          </div>
        </div>
        {hardware.source === "manual" && (
          <div className="flex items-center gap-2 text-muted-foreground text-xs">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            当前使用你校准后的硬件数据
          </div>
        )}
      </CardContent>
    </Card>
  )
}
