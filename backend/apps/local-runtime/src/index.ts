// biome-ignore-all lint/correctness/noUndeclaredVariables: Bun is the declared runtime for this sidecar.
import { createHash, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createWriteStream, existsSync } from "node:fs"
import { appendFile, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { cpus, homedir, totalmem } from "node:os"
import { basename, join, resolve } from "node:path"

// Modified for Tianqi desktop on 2026-12-30. See NOTICE-SIMING.md.
const HOST = "127.0.0.1"
const PORT = Number(process.env.OPENWRITE_LOCAL_RUNTIME_PORT || 3200)
const USER_AGENT = "Tianqi-Local-Runtime/1.0.0"
const LOCAL_ORIGIN =
  /^(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?|tauri:\/\/localhost|https?:\/\/tauri\.localhost)$/
const RELEASE_API = "https://api.github.com/repos/ggml-org/llama.cpp/releases/latest"
const UV_RELEASE_API = "https://api.github.com/repos/astral-sh/uv/releases/latest"
const TRAINING_MODELS: Record<string, { label: string; modelId: string; minVramGb: number }> = {
  "qwen3-4b": { label: "Qwen3 4B", modelId: "Qwen/Qwen3-4B", minVramGb: 8 },
  "qwen3-8b": { label: "Qwen3 8B", modelId: "Qwen/Qwen3-8B", minVramGb: 12 },
  "qwen3-14b": { label: "Qwen3 14B", modelId: "Qwen/Qwen3-14B", minVramGb: 24 },
}

const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
const openWriteHome = resolve(process.env.TIANQI_LOCAL_HOME || join(localAppData, "TianqiWriter"))
const dataPath = join(openWriteHome, "local-runtime.json")
const modelsRoot = join(openWriteHome, "models")
const runtimesRoot = join(openWriteHome, "runtimes")
const downloadsRoot = join(openWriteHome, "downloads")
const trainingRoot = join(openWriteHome, "training")
const logsRoot = join(openWriteHome, "logs")
const projectsRoot = join(openWriteHome, "projects")
const skillsRoot = join(openWriteHome, "skills")
const exportsRoot = join(openWriteHome, "exports")
const backupsRoot = join(openWriteHome, "backups")

type TaskStatus = "queued" | "running" | "completed" | "failed"
type TrainingStatus =
  | "queued"
  | "preparing"
  | "running"
  | "paused"
  | "cancelling"
  | "cancelled"
  | "converting"
  | "completed"
  | "failed"

interface HardwareProfile {
  cpuCount: number
  gpuName: string
  memoryGb: number
  nvidiaAvailable: boolean
  recommendedContext: number
  trainingSupported: boolean
  vramGb: number
}

interface RuntimeInstallation {
  assetName: string
  backend: "cuda" | "cpu"
  executablePath: string
  installedAt: string
  installPath: string
  version: string
}

interface InstalledModel {
  baseModelId?: string
  contextLength: number
  filePath: string
  files: string[]
  id: string
  installedAt: string
  name: string
  quantization: string
  repository: string
  sizeBytes: number
}

interface AdapterRecord {
  baseModelId: string
  createdAt: string
  defaultForWriting: boolean
  enabled: boolean
  filePath: string
  id: string
  metrics: Record<string, unknown>
  name: string
  projectId?: string
  weight: number
}

interface DatasetRecord {
  averageLength: number
  createdAt: string
  evalCount: number
  filePath: string
  id: string
  name: string
  projectId?: string
  rightsConfirmed: boolean
  sampleCount: number
  sourceName?: string
  trainCount: number
}

interface TrainingJob {
  adapterId?: string
  baseModelId: string
  completedAt?: string
  config: {
    batchSize: number
    epochs: number
    gradientAccumulation: number
    learningRate: number
    loraRank: number
    maxSequenceLength: number
  }
  createdAt: string
  currentStep: number
  datasetId: string
  error?: string
  id: string
  logPath: string
  metrics: Record<string, unknown>
  name: string
  outputPath?: string
  progress: number
  projectId?: string
  status: TrainingStatus
  totalSteps: number
}

interface PersistedState {
  adapters: AdapterRecord[]
  datasets: DatasetRecord[]
  models: InstalledModel[]
  runtime?: RuntimeInstallation
  tasks: TaskRecord[]
  trainingJobs: TrainingJob[]
}

interface TaskRecord {
  createdAt: string
  error?: string
  id: string
  kind: string
  message: string
  payload?: unknown
  progress: number
  result?: unknown
  status: TaskStatus
  updatedAt: string
}

interface RuntimeProcessState {
  adjustment?: string
  baseUrl?: string
  contextLength?: number
  logPath?: string
  modelId?: string
  pid?: number
  port?: number
  running: boolean
}

const emptyState = (): PersistedState => ({
  adapters: [],
  datasets: [],
  models: [],
  tasks: [],
  trainingJobs: [],
})

await Promise.all(
  [
    openWriteHome,
    modelsRoot,
    runtimesRoot,
    downloadsRoot,
    trainingRoot,
    logsRoot,
    projectsRoot,
    skillsRoot,
    exportsRoot,
    backupsRoot,
  ].map((path) => mkdir(path, { recursive: true }))
)

const storageDirectories = {
  root: openWriteHome,
  projects: projectsRoot,
  models: modelsRoot,
  training: trainingRoot,
  skills: skillsRoot,
  exports: exportsRoot,
  backups: backupsRoot,
  logs: logsRoot,
  downloads: downloadsRoot,
  runtimes: runtimesRoot,
} as const

type StorageDirectoryKind = keyof typeof storageDirectories

function openStorageDirectory(kind: StorageDirectoryKind): void {
  const path = storageDirectories[kind]
  if (!path) {
    throw new Error("不支持的数据目录")
  }
  if (process.platform === "win32") {
    Bun.spawn(["explorer.exe", path], { stderr: "ignore", stdout: "ignore" })
    return
  }
  if (process.platform === "darwin") {
    Bun.spawn(["open", path], { stderr: "ignore", stdout: "ignore" })
    return
  }
  Bun.spawn(["xdg-open", path], { stderr: "ignore", stdout: "ignore" })
}

const state = await loadState()
const tasks = new Map<string, TaskRecord>(state.tasks.map((task) => [task.id, task]))
const trainingProcesses = new Map<string, ReturnType<typeof Bun.spawn>>()
let runtimeProcess: ReturnType<typeof Bun.spawn> | undefined
let runtimeStatus: RuntimeProcessState = { running: false }
let persistQueue = Promise.resolve()

async function loadState(): Promise<PersistedState> {
  try {
    const stored = JSON.parse(await readFile(dataPath, "utf8")) as Partial<PersistedState>
    return {
      ...emptyState(),
      ...stored,
      tasks: stored.tasks || [],
    }
  } catch {
    return emptyState()
  }
}

function persistState(): Promise<void> {
  persistQueue = persistQueue.then(async () => {
    state.tasks = [...tasks.values()].slice(0, 100)
    const temporary = `${dataPath}.tmp`
    await writeFile(temporary, JSON.stringify(state, null, 2), "utf8")
    await rename(temporary, dataPath)
  })
  return persistQueue
}

let scheduledPersist: ReturnType<typeof setTimeout> | undefined

function schedulePersistState(): void {
  if (scheduledPersist) {
    return
  }
  scheduledPersist = setTimeout(() => {
    scheduledPersist = undefined
    persistState().catch(() => undefined)
  }, 250)
}

function now(): string {
  return new Date().toISOString()
}

function responseJson(value: unknown, status = 200, origin?: string): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8" }
  if (origin && LOCAL_ORIGIN.test(origin)) {
    headers["Access-Control-Allow-Origin"] = origin
    headers.Vary = "Origin"
  }
  return new Response(JSON.stringify(value), { headers, status })
}

function errorJson(error: unknown, status = 400, origin?: string): Response {
  const message = error instanceof Error ? error.message : String(error)
  return responseJson({ error: message }, status, origin)
}

function startTask(
  kind: string,
  runner: (update: (progress: number, message: string) => void) => Promise<unknown>,
  payload?: unknown,
  recoveredTask?: TaskRecord
): TaskRecord {
  const timestamp = now()
  const task: TaskRecord = recoveredTask ?? {
    createdAt: timestamp,
    id: randomUUID(),
    kind,
    message: "等待开始",
    payload,
    progress: 0,
    status: "queued",
    updatedAt: timestamp,
  }
  task.kind = kind
  task.payload = payload ?? task.payload
  task.error = undefined
  task.status = "queued"
  tasks.set(task.id, task)
  schedulePersistState()
  const execute = async () => {
    task.status = "running"
    task.updatedAt = now()
    schedulePersistState()
    try {
      task.result = await runner((progress, message) => {
        task.progress = Math.max(0, Math.min(1, progress))
        task.message = message
        task.updatedAt = now()
        schedulePersistState()
      })
      task.progress = 1
      task.message = "完成"
      task.status = "completed"
    } catch (error) {
      task.error = error instanceof Error ? error.message : String(error)
      task.message = task.error
      task.status = "failed"
    }
    task.updatedAt = now()
    await persistState()
  }
  execute().catch(() => undefined)
  return task
}

function matchingActiveTask(kind: string, payload?: unknown): TaskRecord | undefined {
  const payloadKey = payload === undefined ? undefined : JSON.stringify(payload)
  return [...tasks.values()].find(
    (task) =>
      task.kind === kind &&
      ["queued", "running"].includes(task.status) &&
      (payloadKey === undefined || JSON.stringify(task.payload) === payloadKey)
  )
}

async function commandText(command: string[], options: { cwd?: string } = {}): Promise<string> {
  const process = Bun.spawn(command, {
    cwd: options.cwd,
    stderr: "pipe",
    stdout: "pipe",
    windowsHide: true,
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ])
  if (exitCode !== 0) {
    throw new Error((stderr || stdout || `${command[0]} 执行失败`).trim())
  }
  return stdout.trim()
}

async function detectHardware(): Promise<HardwareProfile> {
  let gpuName = "未检测到独立显卡"
  let vramGb = 0
  let nvidiaAvailable = false
  try {
    const output = await commandText([
      "nvidia-smi",
      "--query-gpu=name,memory.total",
      "--format=csv,noheader,nounits",
    ])
    const line = output.split(/\r?\n/)[0] || ""
    const separator = line.lastIndexOf(",")
    if (separator > 0) {
      gpuName = line.slice(0, separator).trim()
      vramGb = Math.round((Number(line.slice(separator + 1).trim()) / 1024) * 10) / 10
      nvidiaAvailable = true
    }
  } catch {
    try {
      const script =
        "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json -Compress"
      const output = await commandText(["powershell.exe", "-NoProfile", "-Command", script])
      const gpu = JSON.parse(output) as { AdapterRAM?: number; Name?: string }
      gpuName = gpu.Name || gpuName
      vramGb = gpu.AdapterRAM ? Math.round((gpu.AdapterRAM / 1024 ** 3) * 10) / 10 : 0
    } catch {
      // The browser UI can still accept manual hardware values.
    }
  }
  const memoryGb = Math.round((totalmem() / 1024 ** 3) * 10) / 10
  return {
    cpuCount: cpus().length,
    gpuName,
    memoryGb,
    nvidiaAvailable,
    recommendedContext: vramGb >= 16 ? 32_768 : vramGb >= 8 ? 16_384 : 8192,
    trainingSupported: nvidiaAvailable && vramGb >= 8,
    vramGb,
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } })
  if (!response.ok) {
    throw new Error(`请求失败：${response.status} ${response.statusText}`)
  }
  return (await response.json()) as T
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Resumable HTTP downloads must handle existing files, range fallbacks, streaming, and progress in one lifecycle.
async function downloadFile(
  url: string,
  target: string,
  update: (progress: number, message: string) => void,
  progressStart = 0,
  progressSpan = 1
): Promise<void> {
  await mkdir(resolve(target, ".."), { recursive: true })
  if (existsSync(target)) {
    update(progressStart + progressSpan, `${basename(target)} 已下载`)
    return
  }
  const partialTarget = `${target}.part`
  let completed = existsSync(partialTarget) ? (await stat(partialTarget)).size : 0
  const headers: Record<string, string> = { "User-Agent": USER_AGENT }
  if (completed > 0) {
    headers.Range = `bytes=${completed}-`
  }
  let response = await fetch(url, { headers, redirect: "follow" })
  if (response.status === 416 && completed > 0) {
    await rename(partialTarget, target)
    update(progressStart + progressSpan, `${basename(target)} 下载完成`)
    return
  }
  if (!(response.ok && response.body)) {
    throw new Error(`下载失败：${response.status} ${response.statusText}`)
  }
  const isResume = completed > 0 && response.status === 206
  if (!isResume && completed > 0) {
    completed = 0
    response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      redirect: "follow",
    })
    if (!(response.ok && response.body)) {
      throw new Error(`下载失败：${response.status} ${response.statusText}`)
    }
  }
  const contentRange = response.headers.get("content-range")
  const totalFromRange = contentRange?.match(/\/(\d+)$/)?.[1]
  const responseLength = Number(response.headers.get("content-length") || 0)
  const total = totalFromRange ? Number(totalFromRange) : completed + responseLength
  const reader = response.body.getReader()
  const file = createWriteStream(partialTarget, { flags: isResume ? "a" : "w" })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!file.write(value)) {
        await once(file, "drain")
      }
      completed += value.byteLength
      if (total > 0) {
        const percent = Math.min(1, completed / total)
        const completedMb = (completed / 1024 / 1024).toFixed(1)
        const totalMb = (total / 1024 / 1024).toFixed(1)
        update(
          progressStart + percent * progressSpan,
          `正在下载 ${basename(target)} · ${completedMb}/${totalMb} MB`
        )
      }
    }
  } finally {
    file.end()
    await once(file, "finish")
  }
  await rename(partialTarget, target)
}

async function expandZip(archive: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true })
  await commandText([
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($archivePath, $destinationPath) Expand-Archive -LiteralPath $archivePath -DestinationPath $destinationPath -Force }",
    archive,
    destination,
  ])
}

async function findFile(root: string, fileName: string): Promise<string | undefined> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      const nested = await findFile(path, fileName)
      if (nested) {
        return nested
      }
    } else if (entry.name.toLowerCase() === fileName.toLowerCase()) {
      return path
    }
  }
  return
}

interface ReleaseAsset {
  browser_download_url: string
  name: string
}

interface GithubRelease {
  assets: ReleaseAsset[]
  tag_name: string
}

function runtimeAssetScore(name: string, hardware: HardwareProfile): number {
  const lowered = name.toLowerCase()
  if (!(lowered.endsWith(".zip") && lowered.includes("win") && lowered.includes("x64"))) {
    return -1000
  }
  let score = lowered.includes("bin") ? 20 : 0
  if (hardware.nvidiaAvailable && lowered.includes("cuda")) {
    score += 50
  }
  if (!hardware.nvidiaAvailable && (lowered.includes("avx2") || lowered.includes("cpu"))) {
    score += 30
  }
  if (lowered.includes("vulkan")) {
    score += 10
  }
  if (lowered.includes("cudart")) {
    score -= 20
  }
  return score
}

async function installRuntime(
  update: (progress: number, message: string) => void
): Promise<RuntimeInstallation> {
  update(0.02, "正在检测硬件")
  const hardware = await detectHardware()
  update(0.06, "正在查询 llama.cpp 最新版本")
  const release = await fetchJson<GithubRelease>(RELEASE_API)
  const candidates = [...release.assets].sort(
    (a, b) => runtimeAssetScore(b.name, hardware) - runtimeAssetScore(a.name, hardware)
  )
  const asset = candidates[0]
  if (!asset || runtimeAssetScore(asset.name, hardware) < 0) {
    throw new Error("没有找到兼容的 llama.cpp Windows x64 运行时")
  }
  const archive = join(downloadsRoot, asset.name)
  await downloadFile(asset.browser_download_url, archive, update, 0.08, 0.55)
  const target = join(runtimesRoot, "llama_cpp", release.tag_name)
  update(0.65, "正在解压 llama.cpp")
  await expandZip(archive, target)
  if (hardware.nvidiaAvailable && asset.name.toLowerCase().includes("cuda")) {
    const cudart = release.assets.find(
      (item) => item.name.toLowerCase().includes("cudart") && item.name.endsWith(".zip")
    )
    if (cudart) {
      const cudartArchive = join(downloadsRoot, cudart.name)
      await downloadFile(cudart.browser_download_url, cudartArchive, update, 0.68, 0.2)
      update(0.89, "正在安装 CUDA 运行库")
      await expandZip(cudartArchive, target)
    }
  }
  const executablePath = await findFile(target, "llama-server.exe")
  if (!executablePath) {
    throw new Error("运行时压缩包内没有 llama-server.exe")
  }
  const installation: RuntimeInstallation = {
    assetName: asset.name,
    backend: asset.name.toLowerCase().includes("cuda") ? "cuda" : "cpu",
    executablePath,
    installPath: target,
    installedAt: now(),
    version: release.tag_name,
  }
  state.runtime = installation
  await persistState()
  update(1, "llama.cpp 安装完成")
  return installation
}

interface HuggingFaceModel {
  siblings?: Array<{ rfilename: string; size?: number }>
}

async function installModel(
  input: {
    baseModelId?: string
    contextLength?: number
    id: string
    name: string
    quantization: string
    repository: string
  },
  update: (progress: number, message: string) => void
): Promise<InstalledModel> {
  const repository = input.repository.trim().replace(/^hf\.co\//, "")
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error("Hugging Face 仓库 ID 不正确")
  }
  const quantization = input.quantization.trim()
  update(0.02, "正在读取 Hugging Face 文件列表")
  const metadata = await fetchJson<HuggingFaceModel>(
    `https://huggingface.co/api/models/${repository}`
  )
  const matches = (metadata.siblings || [])
    .filter((file) => {
      const name = file.rfilename.toLowerCase()
      return name.endsWith(".gguf") && name.includes(quantization.toLowerCase())
    })
    .sort((a, b) => a.rfilename.localeCompare(b.rfilename))
  if (matches.length === 0) {
    throw new Error(`仓库中没有找到 ${quantization} GGUF 文件`)
  }
  const modelDirectory = join(modelsRoot, input.id, quantization)
  await mkdir(modelDirectory, { recursive: true })
  const files: string[] = []
  for (let index = 0; index < matches.length; index += 1) {
    const remote = matches[index]
    const target = join(modelDirectory, basename(remote.rfilename))
    await downloadFile(
      `https://huggingface.co/${repository}/resolve/main/${remote.rfilename}`,
      target,
      update,
      index / matches.length,
      1 / matches.length
    )
    files.push(target)
  }
  const fileStats = await Promise.all(files.map((file) => stat(file)))
  const model: InstalledModel = {
    baseModelId: input.baseModelId,
    contextLength: input.contextLength || 16_384,
    filePath: files[0],
    files,
    id: input.id,
    installedAt: now(),
    name: input.name,
    quantization,
    repository,
    sizeBytes: fileStats.reduce((sum, item) => sum + item.size, 0),
  }
  state.models = [...state.models.filter((item) => item.id !== model.id), model]
  await persistState()
  return model
}

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, HOST, () => {
      const address = server.address()
      if (!address || typeof address === "string") {
        server.close()
        reject(new Error("无法分配本地端口"))
        return
      }
      const port = address.port
      server.close(() => resolvePort(port))
    })
  })
}

async function stopRuntime(): Promise<void> {
  if (runtimeProcess) {
    runtimeProcess.kill()
    await Promise.race([runtimeProcess.exited, Bun.sleep(5000)])
    runtimeProcess = undefined
  }
  runtimeStatus = { running: false }
}

async function healthCheck(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

// The fallback matrix is intentionally kept together so each failed GPU profile can degrade safely.
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Runtime fallback orchestration is linear and bounded.
async function launchRuntime(
  input: { adapterIds?: string[]; contextLength?: number; modelId: string; projectId?: string },
  update: (progress: number, message: string) => void
): Promise<RuntimeProcessState> {
  if (!(state.runtime && existsSync(state.runtime.executablePath))) {
    throw new Error("请先安装天启写作助手内置的 llama.cpp 运行时")
  }
  const model = state.models.find((item) => item.id === input.modelId)
  if (!(model && existsSync(model.filePath))) {
    throw new Error("本地模型不存在或文件已移动")
  }
  await stopRuntime()
  const hardware = await detectHardware()
  const requestedContext = Math.min(input.contextLength || model.contextLength, model.contextLength)
  const selectedAdapterIds = new Set(input.adapterIds || [])
  const adapters = state.adapters.filter(
    (adapter) =>
      adapter.enabled &&
      adapter.baseModelId === (model.baseModelId || model.id) &&
      existsSync(adapter.filePath) &&
      (selectedAdapterIds.has(adapter.id) ||
        adapter.defaultForWriting ||
        (input.projectId && adapter.projectId === input.projectId))
  )
  const profiles = hardware.nvidiaAvailable
    ? [
        { context: requestedContext, gpuLayers: 99 },
        { context: Math.max(4096, Math.floor(requestedContext / 2)), gpuLayers: 40 },
        { context: Math.max(4096, Math.floor(requestedContext / 2)), gpuLayers: 0 },
      ]
    : [
        { context: requestedContext, gpuLayers: 0 },
        { context: Math.max(4096, Math.floor(requestedContext / 2)), gpuLayers: 0 },
      ]
  let lastError = "模型加载失败"
  for (let index = 0; index < profiles.length; index += 1) {
    const profile = profiles[index]
    const port = await freePort()
    const logPath = join(logsRoot, `llama-${Date.now()}-${index}.log`)
    const command = [
      state.runtime.executablePath,
      "--model",
      model.filePath,
      "--host",
      HOST,
      "--port",
      String(port),
      "--ctx-size",
      String(profile.context),
      "--alias",
      model.id,
      "--threads",
      String(Math.max(2, hardware.cpuCount - 1)),
      "--parallel",
      "1",
      "--jinja",
      "--no-webui",
      "--gpu-layers",
      String(profile.gpuLayers),
    ]
    for (const adapter of adapters) {
      command.push("--lora-scaled", adapter.filePath, String(adapter.weight))
    }
    const stdoutPath = `${logPath}.out`
    runtimeProcess = Bun.spawn(command, {
      stderr: Bun.file(logPath),
      stdout: Bun.file(stdoutPath),
      windowsHide: true,
    })
    runtimeStatus = {
      adjustment:
        index === 0
          ? undefined
          : `已自动降级为 GPU 层 ${profile.gpuLayers}、上下文 ${profile.context}`,
      baseUrl: `http://${HOST}:${port}/v1`,
      contextLength: profile.context,
      logPath,
      modelId: model.id,
      pid: runtimeProcess.pid,
      port,
      running: false,
    }
    update(index / profiles.length, `正在加载 ${model.name}`)
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline) {
      if (await healthCheck(`http://${HOST}:${port}/health`)) {
        runtimeStatus.running = true
        return runtimeStatus
      }
      if (runtimeProcess.exitCode !== null) {
        lastError = profile.gpuLayers > 0 ? "显存不足或 GPU 加载失败" : "CPU 加载失败"
        break
      }
      await Bun.sleep(500)
    }
    runtimeProcess.kill()
  }
  runtimeProcess = undefined
  runtimeStatus = { running: false }
  throw new Error(`${lastError}，请降低量化精度或上下文长度`)
}

async function ensureUv(update: (progress: number, message: string) => void): Promise<string> {
  const uvPath = join(runtimesRoot, "trainer", "uv.exe")
  if (existsSync(uvPath)) {
    return uvPath
  }
  update(0.02, "正在查询 uv 训练环境")
  const release = await fetchJson<GithubRelease>(UV_RELEASE_API)
  const asset = release.assets.find(
    (item) => item.name.includes("x86_64-pc-windows-msvc") && item.name.endsWith(".zip")
  )
  if (!asset) {
    throw new Error("没有找到 Windows 版 uv")
  }
  const archive = join(downloadsRoot, asset.name)
  await downloadFile(asset.browser_download_url, archive, update, 0.05, 0.25)
  const destination = join(runtimesRoot, "trainer")
  await expandZip(archive, destination)
  const found = await findFile(destination, "uv.exe")
  if (!found) {
    throw new Error("uv 压缩包中没有 uv.exe")
  }
  if (found !== uvPath) {
    await Bun.write(uvPath, Bun.file(found))
  }
  return uvPath
}

async function ensureTrainingEnvironment(
  update: (progress: number, message: string) => void
): Promise<{ python: string; ready: true }> {
  const hardware = await detectHardware()
  if (!hardware.trainingSupported) {
    throw new Error("内置 QLoRA 训练需要至少 8GB 显存的 NVIDIA 显卡")
  }
  const uv = await ensureUv(update)
  const environment = join(runtimesRoot, "trainer", "venv")
  const python = join(environment, "Scripts", "python.exe")
  if (!existsSync(python)) {
    update(0.32, "正在创建隔离的 Python 3.11 环境")
    await commandText([uv, "venv", environment, "--python", "3.11"])
  }
  const marker = join(environment, ".openwrite-training-ready")
  if (!existsSync(marker)) {
    update(0.4, "正在安装 QLoRA 训练依赖，首次安装需要较长时间")
    await commandText([
      uv,
      "pip",
      "install",
      "--python",
      python,
      "torch",
      "transformers>=4.51",
      "datasets>=3.0",
      "accelerate>=1.0",
      "peft>=0.15",
      "trl>=0.17",
      "bitsandbytes>=0.45",
      "safetensors",
      "huggingface_hub",
    ])
    await writeFile(marker, "0.1.0", "utf8")
  }
  update(1, "训练环境已就绪")
  return { python, ready: true }
}

const TRAINER_SCRIPT = String.raw`
import json
import sys
from pathlib import Path
import torch
from datasets import Dataset
from peft import LoraConfig
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, TrainerCallback
from trl import SFTConfig, SFTTrainer

cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
control = Path(cfg["control_file"])
output = Path(cfg["output_dir"])
output.mkdir(parents=True, exist_ok=True)

def emit(event, **payload):
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)

class OpenWriteCallback(TrainerCallback):
    def on_step_end(self, args, state, control_state, **kwargs):
        emit("progress", step=state.global_step, total=state.max_steps, progress=state.global_step / max(1, state.max_steps))
        command = control.read_text(encoding="utf-8").strip() if control.exists() else ""
        if command in {"pause", "cancel"}:
            control_state.should_save = True
            control_state.should_training_stop = True
            emit(command, step=state.global_step)
        return control_state

records = [json.loads(line) for line in Path(cfg["dataset_path"]).read_text(encoding="utf-8").splitlines() if line.strip()]
train = [row for row in records if row.get("split") != "eval"]
evaluation = [row for row in records if row.get("split") == "eval"]

def format_record(row):
    instruction, source, answer = row.get("instruction", ""), row.get("input", ""), row.get("output", "")
    return {"text": f"<|im_start|>system\n你是天启写作助手的小说写作模型。<|im_end|>\n<|im_start|>user\n{instruction}\n{source}<|im_end|>\n<|im_start|>assistant\n{answer}<|im_end|>"}

train_ds = Dataset.from_list([format_record(row) for row in train])
eval_ds = Dataset.from_list([format_record(row) for row in evaluation])
quant = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True)
tokenizer = AutoTokenizer.from_pretrained(cfg["model_id"], trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(cfg["model_id"], quantization_config=quant, device_map="auto", trust_remote_code=True)
peft = LoraConfig(r=cfg["lora_rank"], lora_alpha=cfg["lora_rank"] * 2, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM", target_modules="all-linear")
args = SFTConfig(output_dir=str(output), num_train_epochs=cfg["epochs"], learning_rate=cfg["learning_rate"], per_device_train_batch_size=cfg["batch_size"], gradient_accumulation_steps=cfg["gradient_accumulation"], max_length=cfg["max_sequence_length"], logging_steps=1, save_steps=max(10, len(train) // 4), save_total_limit=3, eval_strategy="steps" if evaluation else "no", eval_steps=max(10, len(train) // 4), bf16=torch.cuda.is_bf16_supported(), fp16=not torch.cuda.is_bf16_supported(), report_to="none", dataset_text_field="text")
trainer = SFTTrainer(model=model, args=args, train_dataset=train_ds, eval_dataset=eval_ds if evaluation else None, peft_config=peft, processing_class=tokenizer, callbacks=[OpenWriteCallback()])
emit("started")
result = trainer.train(resume_from_checkpoint=cfg.get("resume_from_checkpoint") or None)
command = control.read_text(encoding="utf-8").strip() if control.exists() else ""
if command in {"pause", "cancel"}:
    emit(command, step=trainer.state.global_step)
    sys.exit(75 if command == "pause" else 76)
trainer.save_model(str(output / "adapter"))
tokenizer.save_pretrained(str(output / "adapter"))
metrics = dict(result.metrics)
if evaluation:
    metrics.update({f"eval_{key}": value for key, value in trainer.evaluate().items()})
emit("completed", metrics=metrics, adapter_path=str(output / "adapter"))
`

async function ensureConverter(
  update: (progress: number, message: string) => void
): Promise<string> {
  const target = join(runtimesRoot, "trainer", "llama_cpp_tools")
  const converter = join(target, "convert_lora_to_gguf.py")
  if (existsSync(converter)) {
    return converter
  }
  const archive = join(downloadsRoot, "llama.cpp-master.zip")
  if (!existsSync(archive)) {
    await downloadFile(
      "https://github.com/ggml-org/llama.cpp/archive/refs/heads/master.zip",
      archive,
      update,
      0,
      0.5
    )
  }
  const sourceRoot = join(runtimesRoot, "trainer", `llama_cpp_source_${Date.now()}`)
  await expandZip(archive, sourceRoot)
  const found = await findFile(sourceRoot, "convert_lora_to_gguf.py")
  if (!found) {
    throw new Error("llama.cpp 源码中没有 LoRA 转换工具")
  }
  await mkdir(target, { recursive: true })
  const sourceDirectory = resolve(found, "..")
  await commandText([
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($sourcePath, $destinationPath) Copy-Item -Path (Join-Path $sourcePath '*') -Destination $destinationPath -Recurse -Force }",
    sourceDirectory,
    target,
  ])
  return converter
}

async function createDataset(input: {
  evalRatio?: number
  name: string
  projectId?: string
  records: Array<{ input?: string; instruction: string; output: string; source?: string }>
  rightsConfirmed: boolean
  sourceName?: string
}): Promise<DatasetRecord> {
  if (!input.rightsConfirmed) {
    throw new Error("必须确认拥有文本的训练使用权")
  }
  const unique = input.records.filter(
    (record, index, all) =>
      record.output.trim().length >= 100 &&
      all.findIndex((item) => item.output.trim() === record.output.trim()) === index
  )
  if (unique.length < 2) {
    throw new Error("有效训练样本不足，至少需要 2 条 100 字以上样本")
  }
  const evalCount = Math.max(1, Math.floor(unique.length * (input.evalRatio || 0.1)))
  const id = randomUUID()
  const filePath = join(trainingRoot, "datasets", `${id}.jsonl`)
  await mkdir(resolve(filePath, ".."), { recursive: true })
  const lines = unique.map((record, index) =>
    JSON.stringify({ ...record, split: index < evalCount ? "eval" : "train" })
  )
  await writeFile(filePath, `${lines.join("\n")}\n`, "utf8")
  const dataset: DatasetRecord = {
    averageLength: Math.round(
      unique.reduce((total, record) => total + record.output.trim().length, 0) / unique.length
    ),
    createdAt: now(),
    evalCount,
    filePath,
    id,
    name: input.name.trim() || "未命名写作训练集",
    projectId: input.projectId,
    rightsConfirmed: true,
    sampleCount: unique.length,
    sourceName: input.sourceName,
    trainCount: unique.length - evalCount,
  }
  state.datasets.unshift(dataset)
  await persistState()
  return dataset
}

async function latestCheckpoint(output: string): Promise<string | undefined> {
  if (!existsSync(output)) {
    return
  }
  const checkpoints = (await readdir(output, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^checkpoint-\d+$/.test(entry.name))
    .sort((a, b) => Number(b.name.split("-")[1]) - Number(a.name.split("-")[1]))
  return checkpoints[0] ? join(output, checkpoints[0].name) : undefined
}

async function startTraining(jobId: string): Promise<void> {
  const job = state.trainingJobs.find((item) => item.id === jobId)
  if (!job || trainingProcesses.has(jobId)) {
    return
  }
  const model = TRAINING_MODELS[job.baseModelId]
  const dataset = state.datasets.find((item) => item.id === job.datasetId)
  if (!(model && dataset)) {
    return
  }
  try {
    job.status = "preparing"
    job.error = undefined
    await persistState()
    const environment = await ensureTrainingEnvironment((_progress, message) => {
      appendTrainingLog(job, message).catch(() => undefined)
    })
    const jobRoot = join(trainingRoot, "jobs", job.id)
    const outputRoot = join(jobRoot, "output")
    const scriptPath = join(jobRoot, "train.py")
    const controlPath = join(jobRoot, "control.txt")
    await mkdir(jobRoot, { recursive: true })
    await writeFile(scriptPath, TRAINER_SCRIPT, "utf8")
    if (!existsSync(controlPath)) {
      await writeFile(controlPath, "", "utf8")
    }
    const configPath = join(jobRoot, "config.json")
    await writeFile(
      configPath,
      JSON.stringify(
        {
          ...job.config,
          control_file: controlPath,
          dataset_path: dataset.filePath,
          model_id: model.modelId,
          output_dir: outputRoot,
          resume_from_checkpoint: await latestCheckpoint(outputRoot),
        },
        null,
        2
      ),
      "utf8"
    )
    job.status = "running"
    await persistState()
    const process = Bun.spawn([environment.python, scriptPath, configPath], {
      stderr: "pipe",
      stdout: "pipe",
      windowsHide: true,
    })
    trainingProcesses.set(job.id, process)
    const consume = async (stream: ReadableStream<Uint8Array> | number | null | undefined) => {
      if (!(stream instanceof ReadableStream)) {
        return
      }
      const reader = stream.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() || ""
        for (const line of lines) {
          await handleTrainingLine(job, line)
        }
      }
      buffer += decoder.decode()
      if (buffer) {
        await handleTrainingLine(job, buffer)
      }
    }
    await Promise.all([consume(process.stdout), consume(process.stderr)])
    const exitCode = await process.exited
    trainingProcesses.delete(job.id)
    const command = existsSync(controlPath) ? (await readFile(controlPath, "utf8")).trim() : ""
    if (command === "cancel" || exitCode === 76) {
      job.status = "cancelled"
    } else if (exitCode === 75) {
      job.status = "paused"
    } else if (exitCode === 0) {
      job.status = "converting"
      job.progress = 0.98
      await persistState()
      const converter = await ensureConverter((_progress, message) => {
        appendTrainingLog(job, message).catch(() => undefined)
      })
      const adapterDirectory = join(outputRoot, "adapter")
      const adapterFile = join(outputRoot, "adapter-f16.gguf")
      await commandText([
        environment.python,
        converter,
        "--base-model-id",
        model.modelId,
        "--outfile",
        adapterFile,
        "--outtype",
        "f16",
        adapterDirectory,
      ])
      if (!existsSync(adapterFile)) {
        throw new Error("LoRA 训练完成，但转换 GGUF 失败")
      }
      const adapter: AdapterRecord = {
        baseModelId: job.baseModelId,
        createdAt: now(),
        defaultForWriting: false,
        enabled: false,
        filePath: adapterFile,
        id: randomUUID(),
        metrics: job.metrics,
        name: job.name,
        projectId: job.projectId,
        weight: 1,
      }
      state.adapters.unshift(adapter)
      job.adapterId = adapter.id
      job.outputPath = adapterFile
      job.progress = 1
      job.status = "completed"
    } else {
      throw new Error(`训练进程退出，代码 ${exitCode}`)
    }
    job.completedAt = ["completed", "cancelled"].includes(job.status) ? now() : undefined
    await persistState()
  } catch (error) {
    trainingProcesses.delete(job.id)
    job.error = error instanceof Error ? error.message : String(error)
    job.status = "failed"
    job.completedAt = now()
    await persistState()
  }
}

async function appendTrainingLog(job: TrainingJob, line: string): Promise<void> {
  await mkdir(resolve(job.logPath, ".."), { recursive: true })
  await appendFile(job.logPath, `${now()} ${line}\n`, "utf8")
}

async function handleTrainingLine(job: TrainingJob, line: string): Promise<void> {
  await appendTrainingLog(job, line)
  try {
    const event = JSON.parse(line) as {
      event?: string
      metrics?: Record<string, unknown>
      progress?: number
      step?: number
      total?: number
    }
    if (event.event === "progress") {
      job.currentStep = Number(event.step || 0)
      job.totalSteps = Number(event.total || 0)
      job.progress = Number(event.progress || 0)
      await persistState()
    } else if (event.event === "completed") {
      job.metrics = event.metrics || {}
    }
  } catch {
    // Library log lines are intentionally kept only in the training log.
  }
}

async function createTrainingJob(input: {
  baseModelId: string
  config?: Partial<TrainingJob["config"]>
  datasetId: string
  name: string
  projectId?: string
}): Promise<TrainingJob> {
  const hardware = await detectHardware()
  const model = TRAINING_MODELS[input.baseModelId]
  if (!model) {
    throw new Error("当前基座不支持内置 QLoRA 训练")
  }
  if (!hardware.trainingSupported) {
    throw new Error("内置 QLoRA 训练需要支持 CUDA 的 NVIDIA 显卡和至少 8GB 显存")
  }
  if (!state.datasets.some((item) => item.id === input.datasetId)) {
    throw new Error("训练集不存在")
  }
  const job: TrainingJob = {
    baseModelId: input.baseModelId,
    config: {
      batchSize: input.config?.batchSize || 1,
      epochs: input.config?.epochs || 2,
      gradientAccumulation: input.config?.gradientAccumulation || 8,
      learningRate: input.config?.learningRate || 0.0002,
      loraRank: input.config?.loraRank || 16,
      maxSequenceLength: input.config?.maxSequenceLength || 2048,
    },
    createdAt: now(),
    currentStep: 0,
    datasetId: input.datasetId,
    id: randomUUID(),
    logPath: join(trainingRoot, "jobs", randomUUID(), "training.log"),
    metrics: {},
    name: input.name.trim() || "写作适配器",
    progress: 0,
    projectId: input.projectId,
    status: "queued",
    totalSteps: 0,
  }
  job.logPath = join(trainingRoot, "jobs", job.id, "training.log")
  state.trainingJobs.unshift(job)
  await persistState()
  startTraining(job.id).catch(() => undefined)
  return job
}

async function controlTraining(jobId: string, action: string): Promise<TrainingJob> {
  const job = state.trainingJobs.find((item) => item.id === jobId)
  if (!job) {
    throw new Error("训练任务不存在")
  }
  const controlPath = join(trainingRoot, "jobs", job.id, "control.txt")
  await mkdir(resolve(controlPath, ".."), { recursive: true })
  if (action === "resume") {
    if (job.status !== "paused") {
      throw new Error("只有暂停的任务可以继续")
    }
    await writeFile(controlPath, "", "utf8")
    job.status = "queued"
    await persistState()
    startTraining(job.id).catch(() => undefined)
  } else if (action === "pause" || action === "cancel") {
    await writeFile(controlPath, action, "utf8")
    if (action === "cancel") {
      job.status = "cancelling"
    }
    await persistState()
  } else {
    throw new Error("不支持的训练控制动作")
  }
  return job
}

function trainingEnvironmentStatus(): { pythonPath: string; ready: boolean } {
  const pythonPath = join(runtimesRoot, "trainer", "venv", "Scripts", "python.exe")
  const readyMarker = join(runtimesRoot, "trainer", "venv", ".openwrite-training-ready")
  return { pythonPath, ready: existsSync(pythonPath) && existsSync(readyMarker) }
}

async function recoverPendingTasks(): Promise<void> {
  const pending = [...tasks.values()].filter((task) => ["queued", "running"].includes(task.status))
  for (const task of pending) {
    task.message = "本地服务已恢复，正在继续任务"
    task.updatedAt = now()
    if (task.kind === "runtime-install") {
      startTask(task.kind, installRuntime, task.payload, task)
    } else if (task.kind === "model-install" && task.payload) {
      const input = task.payload as Parameters<typeof installModel>[0]
      startTask(task.kind, (update) => installModel(input, update), input, task)
    } else if (task.kind === "training-environment") {
      startTask(task.kind, ensureTrainingEnvironment, task.payload, task)
    } else {
      task.status = "failed"
      task.error = "本地服务重启后无法安全恢复这个任务，请重新执行"
      task.message = task.error
    }
  }
  await persistState()
}

async function proxyOpenAiRequest(request: Request, url: URL, origin?: string): Promise<Response> {
  if (!(runtimeStatus.running && runtimeStatus.baseUrl)) {
    return errorJson("本地模型尚未启动", 503, origin)
  }
  const targetBase = runtimeStatus.baseUrl.replace(/\/$/, "")
  const targetPath = url.pathname.replace(/^\/v1/, "")
  const headers = new Headers(request.headers)
  headers.delete("host")
  headers.delete("origin")
  const upstream = await fetch(`${targetBase}${targetPath}${url.search}`, {
    body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.arrayBuffer(),
    headers,
    method: request.method,
  })
  const responseHeaders = new Headers(upstream.headers)
  if (origin) {
    responseHeaders.set("Access-Control-Allow-Origin", origin)
  }
  responseHeaders.set("Cache-Control", "no-store")
  return new Response(upstream.body, {
    headers: responseHeaders,
    status: upstream.status,
    statusText: upstream.statusText,
  })
}

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256")
  hash.update(await readFile(path))
  return hash.digest("hex")
}

const server = Bun.serve({
  // This is an explicit local HTTP router; keeping the route table in one place makes its security boundary auditable.
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Local API route dispatch is intentionally explicit.
  fetch: async (request) => {
    const url = new URL(request.url)
    const origin = request.headers.get("origin") || undefined
    if (
      origin &&
      (PORT === 32_302 || PORT === 32_402
        ? origin !== `http://127.0.0.1:${PORT - 1}`
        : !LOCAL_ORIGIN.test(origin))
    ) {
      return errorJson("只允许本机的天启写作助手页面访问", 403)
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
          ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
        },
        status: 204,
      })
    }
    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return responseJson({ home: openWriteHome, status: "ok", version: "0.1.0" }, 200, origin)
      }
      if (request.method === "GET" && url.pathname === "/storage") {
        return responseJson(storageDirectories, 200, origin)
      }
      if (request.method === "POST" && url.pathname === "/storage/open") {
        const input = (await request.json()) as { kind?: StorageDirectoryKind }
        if (!(input.kind && input.kind in storageDirectories)) {
          throw new Error("请选择要打开的数据目录")
        }
        openStorageDirectory(input.kind)
        return responseJson({ opened: storageDirectories[input.kind] }, 200, origin)
      }
      if (request.method === "GET" && url.pathname === "/hardware") {
        return responseJson(await detectHardware(), 200, origin)
      }
      if (url.pathname === "/v1" || url.pathname.startsWith("/v1/")) {
        return await proxyOpenAiRequest(request, url, origin)
      }
      if (request.method === "GET" && url.pathname === "/runtime") {
        if (runtimeStatus.running && runtimeStatus.baseUrl) {
          runtimeStatus.running = await healthCheck(
            runtimeStatus.baseUrl.replace(/\/v1$/, "/health")
          )
        }
        return responseJson({ installation: state.runtime, process: runtimeStatus }, 200, origin)
      }
      if (request.method === "POST" && url.pathname === "/runtime/install") {
        return responseJson(
          matchingActiveTask("runtime-install") || startTask("runtime-install", installRuntime),
          202,
          origin
        )
      }
      if (request.method === "POST" && url.pathname === "/runtime/start") {
        const input = (await request.json()) as Parameters<typeof launchRuntime>[0]
        return responseJson(
          matchingActiveTask("runtime-start", input) ||
            startTask("runtime-start", (update) => launchRuntime(input, update), input),
          202,
          origin
        )
      }
      if (request.method === "POST" && url.pathname === "/runtime/stop") {
        await stopRuntime()
        return responseJson({ stopped: true }, 200, origin)
      }
      if (request.method === "GET" && url.pathname === "/models") {
        return responseJson(state.models, 200, origin)
      }
      if (request.method === "POST" && url.pathname === "/models/install") {
        const input = (await request.json()) as Parameters<typeof installModel>[0]
        return responseJson(
          matchingActiveTask("model-install", input) ||
            startTask("model-install", (update) => installModel(input, update), input),
          202,
          origin
        )
      }
      if (request.method === "GET" && url.pathname === "/adapters") {
        return responseJson(state.adapters, 200, origin)
      }
      const adapterMatch = url.pathname.match(/^\/adapters\/([^/]+)$/)
      if (request.method === "PATCH" && adapterMatch) {
        const adapter = state.adapters.find((item) => item.id === adapterMatch[1])
        if (!adapter) {
          throw new Error("适配器不存在")
        }
        const patch = (await request.json()) as Partial<
          Pick<AdapterRecord, "defaultForWriting" | "enabled" | "name" | "weight">
        >
        if (typeof patch.enabled === "boolean") {
          adapter.enabled = patch.enabled
        }
        if (typeof patch.defaultForWriting === "boolean") {
          if (patch.defaultForWriting) {
            for (const item of state.adapters) {
              item.defaultForWriting = false
            }
          }
          adapter.defaultForWriting = patch.defaultForWriting
        }
        if (typeof patch.name === "string" && patch.name.trim()) {
          adapter.name = patch.name.trim()
        }
        if (typeof patch.weight === "number") {
          adapter.weight = Math.max(0, Math.min(2, patch.weight))
        }
        await persistState()
        return responseJson(adapter, 200, origin)
      }
      if (request.method === "GET" && url.pathname === "/training") {
        return responseJson(
          {
            datasets: state.datasets,
            environment: trainingEnvironmentStatus(),
            jobs: state.trainingJobs,
            models: TRAINING_MODELS,
          },
          200,
          origin
        )
      }
      if (request.method === "POST" && url.pathname === "/training/environment/install") {
        return responseJson(
          matchingActiveTask("training-environment") ||
            startTask("training-environment", ensureTrainingEnvironment),
          202,
          origin
        )
      }
      if (request.method === "POST" && url.pathname === "/training/datasets") {
        return responseJson(await createDataset(await request.json()), 201, origin)
      }
      if (request.method === "POST" && url.pathname === "/training/jobs") {
        return responseJson(await createTrainingJob(await request.json()), 201, origin)
      }
      const trainingActionMatch = url.pathname.match(
        /^\/training\/jobs\/([^/]+)\/(pause|resume|cancel)$/
      )
      if (request.method === "POST" && trainingActionMatch) {
        return responseJson(
          await controlTraining(trainingActionMatch[1], trainingActionMatch[2]),
          200,
          origin
        )
      }
      const taskMatch = url.pathname.match(/^\/tasks\/([^/]+)$/)
      if (request.method === "GET" && taskMatch) {
        const task = tasks.get(taskMatch[1])
        return task ? responseJson(task, 200, origin) : errorJson("任务不存在", 404, origin)
      }
      if (request.method === "GET" && url.pathname === "/tasks") {
        const status = url.searchParams.get("status")
        const kind = url.searchParams.get("kind")
        const result = [...tasks.values()]
          .filter((task) => (!status || task.status === status) && (!kind || task.kind === kind))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        return responseJson(result, 200, origin)
      }
      if (request.method === "GET" && url.pathname === "/debug/state-hash") {
        return responseJson({ sha256: await sha256(dataPath) }, 200, origin)
      }
      return errorJson("接口不存在", 404, origin)
    } catch (error) {
      return errorJson(error, 400, origin)
    }
  },
  hostname: HOST,
  port: PORT,
})

const shutdown = async () => {
  await stopRuntime()
  for (const process of trainingProcesses.values()) {
    process.kill()
  }
  server.stop(true)
  process.exit(0)
}

process.on("SIGINT", () => shutdown().catch(() => process.exit(1)))
process.on("SIGTERM", () => shutdown().catch(() => process.exit(1)))

console.log(`天启写作助手本地运行时正在监听 http://${HOST}:${server.port}`)
recoverPendingTasks().catch((error) => console.error("Failed to recover background tasks", error))
