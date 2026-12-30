const configuredRuntime = (
  (import.meta.env.VITE_LOCAL_RUNTIME_URL as string | undefined) ?? "http://127.0.0.1:32202"
).replace(/\/+$/, "")
export const LOCAL_RUNTIME_URL =
  import.meta.env.VITE_OPENWRITE_DESKTOP === "1" &&
  window.location.origin === "http://127.0.0.1:32401"
    ? "http://127.0.0.1:32402"
    : configuredRuntime

export interface ManagedHardwareProfile {
  cpuCount: number
  gpuName: string
  memoryGb: number
  nvidiaAvailable: boolean
  recommendedContext: number
  trainingSupported: boolean
  vramGb: number
}

export interface ManagedStorageDirectories {
  backups: string
  downloads: string
  exports: string
  logs: string
  models: string
  projects: string
  root: string
  runtimes: string
  skills: string
  training: string
}

export interface RuntimeInstallation {
  assetName: string
  backend: "cuda" | "cpu"
  executablePath: string
  installedAt: string
  installPath: string
  version: string
}

export interface ManagedRuntimeState {
  installation?: RuntimeInstallation
  process: {
    adjustment?: string
    baseUrl?: string
    contextLength?: number
    logPath?: string
    modelId?: string
    pid?: number
    port?: number
    running: boolean
  }
}

export interface InstalledLocalModel {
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

export interface LocalAdapter {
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

export interface TrainingDataset {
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

export interface TrainingJob {
  adapterId?: string
  baseModelId: string
  completedAt?: string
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
  status: string
  totalSteps: number
}

export interface TrainingOverview {
  datasets: TrainingDataset[]
  environment: { pythonPath: string; ready: boolean }
  jobs: TrainingJob[]
  models: Record<string, { label: string; minVramGb: number; modelId: string }>
}

export interface LocalTask<T = unknown> {
  createdAt: string
  error?: string
  id: string
  kind: string
  message: string
  payload?: unknown
  progress: number
  result?: T
  status: "queued" | "running" | "completed" | "failed"
  updatedAt: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${LOCAL_RUNTIME_URL}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new Error(
      import.meta.env.VITE_OPENWRITE_DESKTOP === "1"
        ? "本地 AI 服务未启动，请重新打开天启写作助手。"
        : "本地 AI 服务未启动。你仍可编辑和保存作品。"
    )
  }
  const body = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) {
    throw new Error(body.error || `${response.status} ${response.statusText}`)
  }
  return body as T
}

export const localRuntimeClient = {
  adapters: () => request<LocalAdapter[]>("/adapters"),
  createDataset: (body: {
    evalRatio?: number
    name: string
    projectId?: string
    records: Array<{ input?: string; instruction: string; output: string; source?: string }>
    rightsConfirmed: boolean
    sourceName?: string
  }) =>
    request<TrainingDataset>("/training/datasets", { body: JSON.stringify(body), method: "POST" }),
  createTrainingJob: (body: {
    baseModelId: string
    config?: Record<string, number>
    datasetId: string
    name: string
    projectId?: string
  }) => request<TrainingJob>("/training/jobs", { body: JSON.stringify(body), method: "POST" }),
  hardware: () => request<ManagedHardwareProfile>("/hardware"),
  health: () => request<{ home: string; status: "ok"; version: string }>("/health"),
  installModel: (body: {
    baseModelId?: string
    contextLength: number
    id: string
    name: string
    quantization: string
    repository: string
  }) => request<LocalTask>("/models/install", { body: JSON.stringify(body), method: "POST" }),
  installRuntime: () => request<LocalTask>("/runtime/install", { method: "POST" }),
  installTrainingEnvironment: () =>
    request<LocalTask>("/training/environment/install", { method: "POST" }),
  models: () => request<InstalledLocalModel[]>("/models"),
  runtime: () => request<ManagedRuntimeState>("/runtime"),
  storage: () => request<ManagedStorageDirectories>("/storage"),
  openStorage: (kind: keyof ManagedStorageDirectories) =>
    request<{ opened: string }>("/storage/open", {
      body: JSON.stringify({ kind }),
      method: "POST",
    }),
  startRuntime: (body: { adapterIds?: string[]; contextLength: number; modelId: string }) =>
    request<LocalTask>("/runtime/start", { body: JSON.stringify(body), method: "POST" }),
  stopRuntime: () => request<{ stopped: true }>("/runtime/stop", { method: "POST" }),
  task: <T = unknown>(taskId: string) => request<LocalTask<T>>(`/tasks/${taskId}`),
  tasks: (filter?: { kind?: string; status?: LocalTask["status"] }) => {
    const query = new URLSearchParams()
    if (filter?.kind) {
      query.set("kind", filter.kind)
    }
    if (filter?.status) {
      query.set("status", filter.status)
    }
    const suffix = query.size ? `?${query.toString()}` : ""
    return request<LocalTask[]>(`/tasks${suffix}`)
  },
  training: () => request<TrainingOverview>("/training"),
  trainingAction: (jobId: string, action: "cancel" | "pause" | "resume") =>
    request<TrainingJob>(`/training/jobs/${jobId}/${action}`, { method: "POST" }),
  updateAdapter: (
    adapterId: string,
    patch: Partial<Pick<LocalAdapter, "defaultForWriting" | "enabled" | "name" | "weight">>
  ) =>
    request<LocalAdapter>(`/adapters/${adapterId}`, {
      body: JSON.stringify(patch),
      method: "PATCH",
    }),
}

export async function waitForLocalTask<T = unknown>(
  taskId: string,
  onProgress?: (task: LocalTask<T>) => void
): Promise<LocalTask<T>> {
  while (true) {
    const task = await localRuntimeClient.task<T>(taskId)
    onProgress?.(task)
    if (task.status === "completed") {
      return task
    }
    if (task.status === "failed") {
      throw new Error(task.error || task.message)
    }
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
}
