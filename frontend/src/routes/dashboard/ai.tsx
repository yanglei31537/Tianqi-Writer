import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { CheckCircle, Cpu, Loader2, Plus, Star, Unplug } from "lucide-react"

// Reusable success icon for toast notifications
const successIcon = <CheckCircle className="h-4 w-4" />

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { OllamaSetup } from "@/components/ollama-setup"
import { PreferencesPage } from "@/components/preferences-page"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Separator } from "@/components/ui/separator"
import { aiProviderQueryKeys, aiProvidersApi, type ProviderId } from "@/lib/api/ai-providers"
import { buildAuthURL, generatePKCEParams } from "@/lib/pkce"

interface AIProvider {
  allowsAnonymous?: boolean
  configurationHelp?: string
  defaultApiUrl?: string
  defaultModel?: string
  description: string
  enabled: boolean
  id: ProviderId
  name: string
  recommended?: boolean
  supportsPKCE?: boolean
}

interface ProviderFormProps {
  apiKey: string
  apiUrl: string
  availableProviders: AIProvider[]
  defaultModel: string
  handleOAuthLogin: () => void
  handleOllamaConnect?: (config: { apiUrl: string; connectionMethod: string }) => void
  handleSubmit: (e: React.FormEvent) => void
  loading: boolean
  oauthLoading: boolean
  preSelectedProviderId?: string | null
  selectedProvider: string
  selectedProviderData: AIProvider | undefined
  selectedProviderSupportsPKCE: boolean
  setApiKey: (key: string) => void
  setApiUrl: (url: string) => void
  setDefaultModel: (model: string) => void
  setSelectedProvider: (provider: string) => void
  setShowManualApiKey: (show: boolean) => void
  showManualApiKey: boolean
}

function AIProvidersPage() {
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [oauthProcessing, setOauthProcessing] = useState(false)
  const queryClient = useQueryClient()
  const refreshAiProviderData = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: aiProviderQueryKeys.list }),
      queryClient.resetQueries({ queryKey: aiProviderQueryKeys.models }),
    ])

  // Prevent double OAuth execution in React StrictMode
  const oauthHandled = useRef(false)

  const {
    data: providers,
    error,
    isPending,
    refetch,
  } = useQuery({
    queryKey: aiProviderQueryKeys.list,
    queryFn: () => aiProvidersApi.list(),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => aiProvidersApi.delete(id),
    onSuccess: async () => {
      await refreshAiProviderData()
      toast.success("AI 服务已断开")
    },
    onError: (deleteError: Error) => {
      toast.error(`断开 AI 服务失败：${deleteError.message}`)
    },
  })

  const setDefaultMutation = useMutation({
    mutationFn: (id: string) => aiProvidersApi.update(id, { isDefault: true }),
    onSuccess: async () => {
      await refreshAiProviderData()
      toast.success("默认 AI 服务已更新")
    },
    onError: (updateError: Error) => {
      toast.error(`设置默认服务失败：${updateError.message}`)
    },
  })

  const oauthMutation = useMutation({
    mutationFn: (params: {
      code: string
      codeVerifier: string
      codeChallengeMethod: "S256" | "plain"
      provider: ProviderId
    }) => aiProvidersApi.exchangeOAuth(params),
    onSuccess: async () => {
      await refreshAiProviderData()
      toast.success("已通过 OAuth 成功连接 AI 服务", {
        icon: successIcon,
      })
      setOauthProcessing(false)
    },
    onError: (oauthError: Error) => {
      toast.error(`OAuth 连接失败：${oauthError.message}`)
      setOauthProcessing(false)
    },
  })

  const handleOAuthCallback = useCallback(
    (code: string) => {
      try {
        setOauthProcessing(true)

        // Find PKCE params for any provider
        let storedParams: string | null = null
        let pkceKey: string | null = null

        for (let i = 0; i < sessionStorage.length; i++) {
          const key = sessionStorage.key(i)
          if (key?.endsWith("-pkce")) {
            storedParams = sessionStorage.getItem(key)
            pkceKey = key
            break
          }
        }

        if (!(storedParams && pkceKey)) {
          toast.error("会话中没有找到 PKCE 参数，请重新发起连接")
          setOauthProcessing(false)
          return
        }

        const {
          codeVerifier,
          codeChallengeMethod,
          providerId,
        }: {
          codeVerifier: string
          codeChallengeMethod: "S256" | "plain"
          providerId: ProviderId
        } = JSON.parse(storedParams)
        sessionStorage.removeItem(pkceKey)

        oauthMutation.mutate({
          code,
          codeVerifier,
          codeChallengeMethod,
          provider: providerId,
        })
      } catch (callbackError) {
        toast.error(
          `OAuth 回调失败：${callbackError instanceof Error ? callbackError.message : "未知错误"}`
        )
        setOauthProcessing(false)
      }
    },
    [oauthMutation]
  )

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    const code = urlParams.get("code")

    if (code && !oauthHandled.current) {
      oauthHandled.current = true
      // OAuth flow - handleOAuthCallback will invalidate and refetch providers
      const newUrl = window.location.pathname
      window.history.replaceState({}, document.title, newUrl)
      handleOAuthCallback(code)
    }
    // No else block needed - TanStack Query handles normal loading
  }, [handleOAuthCallback])

  const availableProviders = useMemo<AIProvider[]>(
    () => [
      {
        id: "openrouter",
        name: "OpenRouter",
        description: "用一个账号切换多家模型",
        recommended: true,
        enabled: true,
        supportsPKCE: true,
      },
      {
        id: "kilo",
        name: "Kilo 公益模型",
        description: "无需密钥，模型列表随服务更新",
        defaultModel: "kilo-auto/free",
        configurationHelp: "免费模型有使用限制，可用列表会变化。请勿提交隐私或机密内容。",
        enabled: true,
        supportsPKCE: false,
        allowsAnonymous: true,
      },
      {
        id: "opencode",
        name: "OpenCode Zen",
        description: "用一个密钥连接多家模型",
        defaultModel: "big-pickle",
        configurationHelp: "连接后，可以在写作和续写时切换可用模型。",
        enabled: true,
        supportsPKCE: false,
      },
      {
        id: "openai",
        name: "OpenAI",
        description: "使用 GPT 系列模型",
        enabled: true,
        supportsPKCE: false,
      },
      {
        id: "anthropic",
        name: "Anthropic",
        description: "使用 Claude 系列模型",
        enabled: true,
        supportsPKCE: false,
      },
      {
        id: "groq",
        name: "Groq",
        description: "Llama-3.1、Mixtral、Gemma（免费）",
        enabled: false,
        supportsPKCE: false,
      },
      {
        id: "gemini",
        name: "Google Gemini",
        description: "Gemini-1.5-Pro, Gemini-1.5-Flash",
        enabled: false,
        supportsPKCE: false,
      },
      {
        id: "cohere",
        name: "Cohere",
        description: "Command-R+, Command-R, Aya",
        enabled: false,
        supportsPKCE: false,
      },
      {
        id: "ollama",
        name: "本地模型",
        description: "连接内置服务、Ollama 或自定义地址",
        enabled: true,
        supportsPKCE: false,
      },
    ],
    []
  )

  // Performance optimization: Create Map for O(1) provider lookups
  const providersMap = useMemo(
    () => new Map(availableProviders.map((provider) => [provider.id, provider])),
    [availableProviders]
  )

  const choices = availableProviders.filter(
    (item) => item.enabled && !providers?.some((saved) => saved.provider === item.id)
  )
  const busy = setDefaultMutation.isPending || deleteMutation.isPending || oauthProcessing
  return (
    <PreferencesPage
      description="连接写作和对话要用的服务。使用云端模型时，相关内容会发送给服务商。"
      title="AI 服务"
    >
      {(isPending || oauthProcessing) && (
        <div className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
          <Loader2 className="size-4 animate-spin" />
          {oauthProcessing ? "正在连接服务…" : "正在读取连接…"}
        </div>
      )}
      {error && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted p-4"
          role="alert"
        >
          <p className="text-destructive text-sm">无法读取已连接的服务。{error.message}</p>
          <Button onClick={() => refetch()} size="sm" variant="outline">
            重试
          </Button>
        </div>
      )}
      {providers && providers.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold text-lg">已连接</h2>
          <ul className="divide-y divide-border rounded-3xl bg-muted px-4 sm:px-5">
            {providers.map((provider) => {
              const data = providersMap.get(provider.provider)
              const name = data?.name ?? provider.provider
              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                  key={provider.id}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium">{name}</h3>
                      {provider.isDefault && (
                        <span className="flex items-center gap-1 rounded-full bg-ai-soft px-2 py-1 text-ai text-xs">
                          <Star className="size-3 fill-current" /> 默认
                        </span>
                      )}
                      {!provider.isActive && (
                        <span className="text-muted-foreground text-xs">未启用</span>
                      )}
                    </div>
                    <p className="mt-1 text-muted-foreground text-sm">
                      {provider.defaultModel || data?.description}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {!provider.isDefault && (
                      <Button
                        aria-label={`将 ${name} 设为默认服务`}
                        disabled={busy}
                        onClick={() => setDefaultMutation.mutate(provider.id)}
                        size="sm"
                        variant="outline"
                      >
                        <Star /> 设为默认
                      </Button>
                    )}
                    <ConfirmDialog
                      cancelText="取消"
                      confirmText="断开连接"
                      description={`将删除 ${name} 已保存的连接信息。再次使用时需要重新连接。`}
                      disabled={busy}
                      onConfirm={() => deleteMutation.mutate(provider.id)}
                      title={`断开 ${name}？`}
                      variant="destructive"
                    >
                      <Button
                        aria-label={`断开 ${name}`}
                        className="text-muted-foreground hover:text-destructive"
                        disabled={busy}
                        size="sm"
                        variant="ghost"
                      >
                        <Unplug /> 断开
                      </Button>
                    </ConfirmDialog>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {providers && choices.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold text-lg">可连接的服务</h2>
          <ul className="divide-y divide-border rounded-3xl bg-muted px-4 sm:px-5">
            {choices.map((provider) => (
              <li className="flex items-center gap-3 py-4 sm:gap-4" key={provider.id}>
                <ProviderIcon provider={provider} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium">{provider.name}</h3>
                    {provider.recommended && (
                      <span className="rounded-full bg-ai-soft px-2 py-0.5 text-ai text-xs">
                        推荐
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-muted-foreground text-sm leading-5">
                    {provider.description}
                  </p>
                </div>
                <Dialog
                  onOpenChange={(open) => setSelectedProviderId(open ? provider.id : null)}
                  open={selectedProviderId === provider.id}
                >
                  <DialogTrigger asChild>
                    <Button
                      aria-label={`连接 ${provider.name}`}
                      className="bg-background text-primary hover:text-primary"
                      disabled={busy}
                      size="sm"
                      variant="outline"
                    >
                      <Plus /> 连接
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto rounded-3xl p-4 [overflow-wrap:anywhere] sm:p-6 [&>*]:min-w-0">
                    <DialogHeader className="pr-6 text-left">
                      <DialogTitle>连接 {provider.name}</DialogTitle>
                      <DialogDescription>{provider.description}</DialogDescription>
                    </DialogHeader>
                    <AddProviderForm
                      availableProviders={[provider]}
                      onSuccess={() => {
                        setSelectedProviderId(null)
                        refreshAiProviderData()
                      }}
                      preSelectedProviderId={provider.id}
                    />
                  </DialogContent>
                </Dialog>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PreferencesPage>
  )
}

function ProviderIcon({ provider }: { provider: AIProvider }) {
  const initials: Partial<Record<ProviderId, string>> = {
    openrouter: "OR",
    opencode: "OC",
    openai: "AI",
  }
  return (
    <span
      aria-hidden="true"
      className="@sm/prefs:flex hidden size-10 shrink-0 items-center justify-center rounded-xl bg-background font-semibold text-primary text-sm"
    >
      {provider.id === "ollama" ? (
        <Cpu className="size-5" />
      ) : (
        initials[provider.id] || provider.name[0]
      )}
    </span>
  )
}

function useOAuthLogin(options: {
  providerId: string
  setOauthLoading: (loading: boolean) => void
}) {
  const { providerId, setOauthLoading } = options

  return async () => {
    try {
      setOauthLoading(true)

      const pkceParams = await generatePKCEParams()

      sessionStorage.setItem(
        `${providerId}-pkce`,
        JSON.stringify({
          codeVerifier: pkceParams.codeVerifier,
          codeChallengeMethod: pkceParams.codeChallengeMethod,
          providerId,
        })
      )

      const callbackUrl = `${window.location.origin}/dashboard/ai`
      const authUrl = buildAuthURL({
        callbackUrl,
        codeChallenge: pkceParams.codeChallenge,
        codeChallengeMethod: pkceParams.codeChallengeMethod,
      })

      window.location.href = authUrl
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "无法发起 OAuth 登录"
      toast.error(errorMessage)
      setOauthLoading(false)
    }
  }
}

function useProviderSubmit(options: {
  selectedProvider: string
  selectedProviderSupportsPKCE: boolean
  showManualApiKey: boolean
  apiKey: string
  apiUrl: string
  defaultModel: string
  onSuccess: () => void
  setLoading: (loading: boolean) => void
  setSelectedProvider: (provider: string) => void
  setApiKey: (key: string) => void
  setApiUrl: (url: string) => void
  setDefaultModel: (model: string) => void
  availableProviders: AIProvider[]
}) {
  const {
    selectedProvider,
    selectedProviderSupportsPKCE,
    showManualApiKey,
    apiKey,
    apiUrl,
    defaultModel,
    onSuccess,
    setLoading,
    setSelectedProvider,
    setApiKey,
    setApiUrl,
    setDefaultModel,
    availableProviders,
  } = options
  return async (e: React.FormEvent) => {
    e.preventDefault()

    const allowsAnonymous =
      availableProviders.find((provider) => provider.id === selectedProvider)?.allowsAnonymous ??
      false
    if (
      (selectedProviderSupportsPKCE && !showManualApiKey) ||
      selectedProvider === "ollama" ||
      !selectedProvider ||
      !(apiKey.trim() || allowsAnonymous)
    ) {
      return
    }

    try {
      setLoading(true)
      await aiProvidersApi.create({
        provider: selectedProvider as ProviderId,
        apiKey,
        apiUrl: apiUrl || undefined,
        providerConfig: defaultModel ? { defaultModel } : undefined,
      })
      // Get provider name for the toast
      const providerData = availableProviders.find((p) => p.id === selectedProvider)
      const providerName = providerData?.name || "AI 服务"
      toast.success(`${providerName} 连接成功`, {
        icon: successIcon,
      })
      onSuccess()
      setSelectedProvider("")
      setApiKey("")
      setApiUrl("")
      setDefaultModel("")
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "AI 服务连接失败"
      toast.error(errorMessage)
    } finally {
      setLoading(false)
    }
  }
}

function AddProviderForm({
  availableProviders,
  preSelectedProviderId,
  onSuccess,
}: {
  availableProviders: AIProvider[]
  preSelectedProviderId?: string | null
  onSuccess: () => void
}) {
  const [selectedProvider, setSelectedProvider] = useState(preSelectedProviderId || "")
  const [apiKey, setApiKey] = useState("")
  const [apiUrl, setApiUrl] = useState("")
  const [defaultModel, setDefaultModel] = useState("")
  const [loading, setLoading] = useState(false)
  const [showManualApiKey, setShowManualApiKey] = useState(false)
  const [oauthLoading, setOauthLoading] = useState(false)

  const selectedProviderData = availableProviders.find(
    (provider) => provider.id === selectedProvider
  )
  const selectedProviderSupportsPKCE = selectedProviderData?.supportsPKCE ?? false
  const selectedDefaultApiUrl = selectedProviderData?.defaultApiUrl || ""
  const selectedDefaultModel = selectedProviderData?.defaultModel || ""

  useEffect(() => {
    setSelectedProvider(preSelectedProviderId || "")
  }, [preSelectedProviderId])

  useEffect(() => {
    setApiUrl(selectedDefaultApiUrl)
    setDefaultModel(selectedDefaultModel)
  }, [selectedDefaultApiUrl, selectedDefaultModel])

  const handleOllamaConnect = async (config: { apiUrl: string; connectionMethod: string }) => {
    try {
      setLoading(true)
      await aiProvidersApi.create({
        provider: "ollama",
        apiKey: "", // Ollama doesn't require API key
        apiUrl: config.apiUrl,
        configuration: {
          connectionMethod: config.connectionMethod,
        },
      })
      toast.success("Ollama 连接成功", {
        icon: successIcon,
      })
      onSuccess()
      setSelectedProvider("")
      setApiKey("")
      setApiUrl("")
      setDefaultModel("")
    } catch (error) {
      toast.error(`Ollama 连接失败：${error instanceof Error ? error.message : "未知错误"}`)
    } finally {
      setLoading(false)
    }
  }
  const handleOAuthLogin = useOAuthLogin({
    providerId: selectedProvider,
    setOauthLoading,
  })
  const handleSubmit = useProviderSubmit({
    selectedProvider,
    selectedProviderSupportsPKCE,
    showManualApiKey,
    apiKey,
    apiUrl,
    defaultModel,
    onSuccess,
    setLoading,
    setSelectedProvider,
    setApiKey,
    setApiUrl,
    setDefaultModel,
    availableProviders,
  })

  return (
    <ProviderForm
      apiKey={apiKey}
      apiUrl={apiUrl}
      availableProviders={availableProviders}
      defaultModel={defaultModel}
      handleOAuthLogin={handleOAuthLogin}
      handleOllamaConnect={handleOllamaConnect}
      handleSubmit={handleSubmit}
      loading={loading}
      oauthLoading={oauthLoading}
      preSelectedProviderId={preSelectedProviderId}
      selectedProvider={selectedProvider}
      selectedProviderData={selectedProviderData}
      selectedProviderSupportsPKCE={selectedProviderSupportsPKCE}
      setApiKey={setApiKey}
      setApiUrl={setApiUrl}
      setDefaultModel={setDefaultModel}
      setSelectedProvider={setSelectedProvider}
      setShowManualApiKey={setShowManualApiKey}
      showManualApiKey={showManualApiKey}
    />
  )
}

function ProviderSelector({
  selectedProvider,
  setSelectedProvider,
  availableProviders,
  selectedProviderData,
}: {
  selectedProvider: string
  setSelectedProvider: (provider: string) => void
  availableProviders: AIProvider[]
  selectedProviderData: AIProvider | undefined
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor="provider">选择 AI 服务</Label>
      <Select onValueChange={setSelectedProvider} value={selectedProvider}>
        <SelectTrigger>
          <SelectValue placeholder="选择一项 AI 服务" />
        </SelectTrigger>
        <SelectContent>
          {availableProviders.map((provider) => (
            <SelectItem key={provider.id} value={provider.id}>
              <div className="flex items-center gap-2">
                {provider.name}
                {provider.recommended && (
                  <Badge className="text-xs" variant="secondary">
                    推荐
                  </Badge>
                )}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selectedProviderData && (
        <p className="mt-1 text-muted-foreground text-sm">{selectedProviderData.description}</p>
      )}
    </div>
  )
}

function OAuthSection({
  oauthLoading,
  showManualApiKey,
  setShowManualApiKey,
  handleOAuthLogin,
}: {
  oauthLoading: boolean
  showManualApiKey: boolean
  setShowManualApiKey: (show: boolean) => void
  handleOAuthLogin: () => void
}) {
  return (
    <div className="space-y-3">
      <Separator />
      {!showManualApiKey && (
        <div className="flex flex-wrap gap-2">
          <Button
            className="flex-1"
            disabled={oauthLoading}
            onClick={handleOAuthLogin}
            type="button"
            variant="default"
          >
            {oauthLoading ? "连接中…" : "OAuth 登录（推荐）"}
          </Button>
          <Button
            className="flex-1"
            onClick={() => setShowManualApiKey(true)}
            type="button"
            variant="outline"
          >
            手动填写 API 密钥
          </Button>
        </div>
      )}
    </div>
  )
}

function ApiKeySection({
  apiKey,
  setApiKey,
  selectedProviderSupportsPKCE,
  showManualApiKey,
  setShowManualApiKey,
}: {
  apiKey: string
  setApiKey: (key: string) => void
  selectedProviderSupportsPKCE: boolean
  showManualApiKey: boolean
  setShowManualApiKey: (show: boolean) => void
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor="apiKey">API 密钥</Label>
        {selectedProviderSupportsPKCE && showManualApiKey && (
          <Button
            onClick={() => setShowManualApiKey(false)}
            size="sm"
            type="button"
            variant="ghost"
          >
            ← 返回 OAuth 登录
          </Button>
        )}
      </div>
      <Input
        id="apiKey"
        onChange={(e) => setApiKey(e.target.value)}
        placeholder="输入 API 密钥"
        required
        type="password"
        value={apiKey}
      />
      <p className="mt-1 text-muted-foreground text-sm">请使用服务商提供的密钥。</p>
    </div>
  )
}

function ProviderConfigurationSection({
  provider,
  apiUrl,
  defaultModel,
  setApiUrl,
  setDefaultModel,
}: {
  provider: AIProvider
  apiUrl: string
  defaultModel: string
  setApiUrl: (url: string) => void
  setDefaultModel: (model: string) => void
}) {
  return (
    <div className="space-y-4 rounded-md border p-3">
      {provider.defaultApiUrl && (
        <div className="space-y-2">
          <Label htmlFor={`${provider.id}-api-url`}>API 接口地址</Label>
          <Input
            id={`${provider.id}-api-url`}
            onChange={(event) => setApiUrl(event.target.value)}
            placeholder={provider.defaultApiUrl}
            required
            type="url"
            value={apiUrl}
          />
        </div>
      )}
      {provider.defaultModel && (
        <div className="space-y-2">
          <Label htmlFor={`${provider.id}-default-model`}>默认模型</Label>
          <Input
            id={`${provider.id}-default-model`}
            onChange={(event) => setDefaultModel(event.target.value)}
            placeholder={provider.defaultModel}
            required
            value={defaultModel}
          />
        </div>
      )}
      {provider.configurationHelp && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          {provider.configurationHelp}
        </p>
      )}
    </div>
  )
}

function ProviderForm({
  selectedProvider,
  setSelectedProvider,
  apiKey,
  setApiKey,
  apiUrl,
  setApiUrl,
  defaultModel,
  setDefaultModel,
  loading,
  oauthLoading,
  showManualApiKey,
  setShowManualApiKey,
  availableProviders,
  preSelectedProviderId,
  selectedProviderData,
  selectedProviderSupportsPKCE,
  handleSubmit,
  handleOAuthLogin,
  handleOllamaConnect,
}: ProviderFormProps) {
  // Extract button state logic for better readability
  const hasSelectedProvider = !!selectedProvider
  const canUseOAuth = selectedProviderSupportsPKCE && !showManualApiKey
  const hasApiKeyForNonPKCE =
    !selectedProviderSupportsPKCE && apiKey.trim() && selectedProvider !== "ollama"
  const hasApiKeyForManualMode = selectedProviderSupportsPKCE && showManualApiKey && apiKey.trim()
  const isOllama = selectedProvider === "ollama"
  const allowsAnonymous = selectedProviderData?.allowsAnonymous ?? false
  const hasRequiredApiUrl = !selectedProviderData?.defaultApiUrl || Boolean(apiUrl.trim())
  const hasRequiredModel = !selectedProviderData?.defaultModel || Boolean(defaultModel.trim())

  const isFormValid =
    hasSelectedProvider &&
    (canUseOAuth || hasApiKeyForNonPKCE || hasApiKeyForManualMode || isOllama || allowsAnonymous) &&
    hasRequiredApiUrl &&
    hasRequiredModel
  const isSubmitDisabled = !isFormValid || loading || oauthLoading
  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      {!preSelectedProviderId && (
        <ProviderSelector
          availableProviders={availableProviders}
          selectedProvider={selectedProvider}
          selectedProviderData={selectedProviderData}
          setSelectedProvider={setSelectedProvider}
        />
      )}

      {selectedProvider === "ollama" && handleOllamaConnect && (
        <div className="space-y-3">
          <Separator />
          <OllamaSetup loading={loading} onConnect={handleOllamaConnect} />
        </div>
      )}

      {selectedProviderSupportsPKCE && (
        <OAuthSection
          handleOAuthLogin={handleOAuthLogin}
          oauthLoading={oauthLoading}
          setShowManualApiKey={setShowManualApiKey}
          showManualApiKey={showManualApiKey}
        />
      )}

      {selectedProvider &&
        selectedProvider !== "ollama" &&
        !selectedProviderData?.allowsAnonymous &&
        (!selectedProviderSupportsPKCE || showManualApiKey) && (
          <ApiKeySection
            apiKey={apiKey}
            selectedProviderSupportsPKCE={selectedProviderSupportsPKCE}
            setApiKey={setApiKey}
            setShowManualApiKey={setShowManualApiKey}
            showManualApiKey={showManualApiKey}
          />
        )}

      {selectedProviderData &&
        (selectedProviderData.defaultApiUrl || selectedProviderData.defaultModel) && (
          <ProviderConfigurationSection
            apiUrl={apiUrl}
            defaultModel={defaultModel}
            provider={selectedProviderData}
            setApiUrl={setApiUrl}
            setDefaultModel={setDefaultModel}
          />
        )}

      {selectedProvider !== "ollama" && !canUseOAuth && (
        <div className="flex justify-end gap-2 pt-2">
          <Button disabled={isSubmitDisabled} type="submit">
            {loading ? "连接中…" : "连接服务"}
          </Button>
        </div>
      )}
    </form>
  )
}

export const Route = createFileRoute("/dashboard/ai")({
  component: AIProvidersPage,
})
