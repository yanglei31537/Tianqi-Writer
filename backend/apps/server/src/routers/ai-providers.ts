import { and, eq, inArray } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { db } from "../db"
import { aiProvider, SUPPORTED_AI_PROVIDERS } from "../db/schema"
import {
  isSupportedAiProvider,
  OPENCODE_ZEN_FREE_CHAT_MODELS,
  validateAiProviderConfiguration,
} from "../lib/ai-provider-config"
import { decryptApiKey, encryptApiKey, hashApiKey } from "../lib/encryption"
import {
  getKiloFreeModels,
  isKiloFreeModelId,
  KILO_DEFAULT_MODEL,
  KILO_FALLBACK_FREE_MODELS,
} from "../lib/kilo-provider"
import { requireAuth } from "../middleware/auth"

interface Env {
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
  ENCRYPTION_KEY: string
}

interface Variables {
  activeOrganization: {
    id: string
    name: string
    slug: string
  } | null
  session: {
    id: string
    userId: string
  }
  user: {
    id: string
    email: string
    name: string
  }
}

const aiProvidersRouter = new Hono<{ Bindings: Env; Variables: Variables }>()

function supportedProvidersFor(userId: string) {
  return and(
    eq(aiProvider.userId, userId),
    inArray(aiProvider.provider, [...SUPPORTED_AI_PROVIDERS])
  )
}

const PROVIDER_DEFAULT_MODELS: Record<string, string> = {
  openrouter: "openrouter/auto",
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-4-5",
  ollama: "llama3.2",
  groq: "llama-3.3-70b-versatile",
  gemini: "gemini-2.0-flash",
  cohere: "command-r-08-2024",
  opencode: "big-pickle",
  kilo: KILO_DEFAULT_MODEL,
}

const PROVIDER_DEFAULT_LABELS: Record<string, string> = {
  ollama: "天启写作助手 本地模型",
  kilo: "Kilo 公益模型",
}

function parseStoredModels(value: string | null): string[] {
  if (!value) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      : []
  } catch {
    return []
  }
}

function availableModelsForProvider(
  item: {
    provider: string
    providerConfig: string | null
    supportedModels: string | null
  },
  kiloFreeModels: readonly string[] = KILO_FALLBACK_FREE_MODELS
): string[] {
  const config = parseStoredProviderConfig(item.providerConfig)
  const configuredModel = typeof config.defaultModel === "string" ? config.defaultModel.trim() : ""
  return [
    ...new Set([
      ...parseStoredModels(item.supportedModels),
      configuredModel,
      PROVIDER_DEFAULT_MODELS[item.provider] || "",
      ...(item.provider === "opencode" ? OPENCODE_ZEN_FREE_CHAT_MODELS : []),
      ...(item.provider === "kilo" ? kiloFreeModels : []),
    ]),
  ].filter(Boolean)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseStoredProviderConfig(value: string | null): Record<string, unknown> {
  if (!value) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function validateProviderRequestConfiguration(options: {
  provider: string
  apiUrl: unknown
  configuration: unknown
  providerConfig: unknown
}): string | null {
  if (
    (options.providerConfig !== undefined && !isRecord(options.providerConfig)) ||
    (options.configuration !== undefined && !isRecord(options.configuration))
  ) {
    return "Provider configuration must be an object"
  }

  return validateAiProviderConfiguration({
    provider: options.provider,
    apiUrl: options.apiUrl,
    providerConfig: {
      ...(options.providerConfig || {}),
      ...(options.configuration || {}),
    },
  })
}

// Apply the local-workspace identity to all routes.
aiProvidersRouter.use("*", requireAuth)

// Helper function to prepare provider configuration
function prepareProviderConfig(
  providerConfig: Record<string, unknown> | undefined,
  apiUrl: string | undefined,
  configuration: Record<string, unknown> | undefined
): string | null {
  const combinedConfig = {
    ...(providerConfig || {}),
    ...(apiUrl == null ? {} : { apiUrl }),
    ...(configuration || {}),
  }

  return Object.keys(combinedConfig).length > 0 ? JSON.stringify(combinedConfig) : null
}

// List user's AI providers
aiProvidersRouter.get("/", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const user = c.get("user")

  const providers = await db
    .select({
      id: aiProvider.id,
      provider: aiProvider.provider,
      keyLabel: aiProvider.keyLabel,
      keyHash: aiProvider.keyHash, // Safe to return, it's just for identification
      isActive: aiProvider.isActive,
      isDefault: aiProvider.isDefault,
      usageLimit: aiProvider.usageLimit,
      usageRemaining: aiProvider.usageRemaining,
      currentUsage: aiProvider.currentUsage,
      supportedModels: aiProvider.supportedModels,
      providerConfig: aiProvider.providerConfig,
      createdAt: aiProvider.createdAt,
      lastUsedAt: aiProvider.lastUsedAt,
    })
    .from(aiProvider)
    .where(supportedProvidersFor(user.id))
    .orderBy(aiProvider.createdAt)

  return c.json({
    providers: providers.map((p) => ({
      ...p,
      defaultModel: availableModelsForProvider(p).at(0) || null,
      supportedModels: availableModelsForProvider(p),
      providerConfig: undefined,
      createdAt: p.createdAt.toISOString(),
      lastUsedAt: p.lastUsedAt?.toISOString() || null,
    })),
  })
})

// Models that can actually be selected in chat and intelligent continuation.
// Every active provider exposes at least its configured/default model, even
// when the provider does not offer a model-discovery endpoint.
aiProvidersRouter.get("/models", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const providers = await db
    .select({
      id: aiProvider.id,
      provider: aiProvider.provider,
      keyLabel: aiProvider.keyLabel,
      isActive: aiProvider.isActive,
      isDefault: aiProvider.isDefault,
      supportedModels: aiProvider.supportedModels,
      providerConfig: aiProvider.providerConfig,
    })
    .from(aiProvider)
    .where(and(supportedProvidersFor(c.get("user").id), eq(aiProvider.isActive, true)))
    .orderBy(aiProvider.createdAt)

  const kiloFreeModels = providers.some((item) => item.provider === "kilo")
    ? await getKiloFreeModels()
    : KILO_FALLBACK_FREE_MODELS

  return c.json({
    models: providers.flatMap((item) =>
      availableModelsForProvider(item, kiloFreeModels).map((model, index) => ({
        id: model,
        providerId: item.id,
        provider: item.provider,
        providerLabel: item.keyLabel || item.provider,
        isDefault: item.isDefault && index === 0,
        isFree:
          (item.provider === "opencode" &&
            OPENCODE_ZEN_FREE_CHAT_MODELS.includes(
              model as (typeof OPENCODE_ZEN_FREE_CHAT_MODELS)[number]
            )) ||
          (item.provider === "kilo" && isKiloFreeModelId(model)),
      }))
    ),
  })
})

// Create new AI provider
aiProvidersRouter.post("/", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const user = c.get("user")

  try {
    const body = await c.req.json()
    const {
      provider,
      apiKey,
      apiUrl,
      configuration,
      keyLabel,
      keyHash,
      providerUserId,
      isDefault = false,
      usageLimit,
      supportedModels,
      providerConfig,
    } = body

    if (!provider) {
      return c.json({ error: "Provider is required" }, 400)
    }

    const configurationError = validateProviderRequestConfiguration({
      provider,
      apiUrl,
      configuration,
      providerConfig,
    })
    if (configurationError) {
      return c.json({ error: configurationError }, 400)
    }

    // Ollama runs locally and Kilo's free gateway supports anonymous access.
    if (provider !== "ollama" && provider !== "kilo" && !apiKey) {
      return c.json({ error: "API key is required for this provider" }, 400)
    }

    // Check if user already has a provider of this type (due to unique constraint)
    const existingProvider = await db
      .select({ id: aiProvider.id })
      .from(aiProvider)
      .where(and(eq(aiProvider.userId, user.id), eq(aiProvider.provider, provider)))
      .limit(1)
      .get()

    if (existingProvider) {
      return c.json(
        { error: "Provider already exists for this user. Use update endpoint instead." },
        409
      )
    }

    // Chat resolves one default across all provider types.
    if (isDefault) {
      await db.update(aiProvider).set({ isDefault: false }).where(eq(aiProvider.userId, user.id))
    }

    const id = crypto.randomUUID()
    const now = new Date()

    // Encrypt the API key before storing (if provided)
    const encryptedApiKey = apiKey ? await encryptApiKey(apiKey, c.env) : ""
    // Generate hash for identification if not provided (skip for Ollama)
    const apiKeyHash = apiKey ? keyHash || (await hashApiKey(apiKey)) : ""

    // Prepare provider config with apiUrl and configuration
    const finalProviderConfig = prepareProviderConfig(providerConfig, apiUrl, configuration)

    await db.insert(aiProvider).values({
      id,
      userId: user.id,
      provider,
      apiKey: encryptedApiKey, // Now encrypted (empty for Ollama)
      keyLabel: keyLabel || PROVIDER_DEFAULT_LABELS[provider] || null,
      keyHash: apiKeyHash, // Empty for Ollama
      providerUserId: providerUserId || null,
      isActive: true,
      isDefault,
      usageLimit: usageLimit || null,
      currentUsage: 0,
      supportedModels: supportedModels ? JSON.stringify(supportedModels) : null,
      providerConfig: finalProviderConfig,
      createdAt: now,
      updatedAt: now,
    })

    return c.json({ success: true, id })
  } catch {
    return c.json({ error: "Failed to create AI provider" }, 500)
  }
})

// Update AI provider
aiProvidersRouter.put("/:id", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const providerId = c.req.param("id")
  const user = c.get("user")

  if (!providerId) {
    return c.json({ error: "Provider ID is required" }, 400)
  }

  try {
    const body = await c.req.json()
    const { keyLabel, isActive, isDefault, usageLimit, supportedModels, providerConfig } = body

    if (providerConfig !== undefined && !isRecord(providerConfig)) {
      return c.json({ error: "Provider configuration must be an object" }, 400)
    }

    const existingProvider = await db
      .select({ provider: aiProvider.provider, providerConfig: aiProvider.providerConfig })
      .from(aiProvider)
      .where(and(eq(aiProvider.id, providerId), supportedProvidersFor(user.id)))
      .limit(1)
      .get()

    if (!existingProvider) {
      return c.json({ error: "Provider not found" }, 404)
    }

    const nextProviderConfig =
      providerConfig === undefined
        ? undefined
        : { ...parseStoredProviderConfig(existingProvider.providerConfig), ...providerConfig }

    if (nextProviderConfig !== undefined) {
      const configurationError = validateAiProviderConfiguration({
        provider: existingProvider.provider,
        apiUrl: nextProviderConfig.apiUrl,
        providerConfig: nextProviderConfig,
      })
      if (configurationError) {
        return c.json({ error: configurationError }, 400)
      }
    }

    // Chat resolves one default across all provider types.
    if (isDefault) {
      await db.update(aiProvider).set({ isDefault: false }).where(eq(aiProvider.userId, user.id))
    }

    await db
      .update(aiProvider)
      .set({
        keyLabel: keyLabel === undefined ? undefined : keyLabel,
        isActive: isActive === undefined ? undefined : isActive,
        isDefault: isDefault === undefined ? undefined : isDefault,
        usageLimit: usageLimit === undefined ? undefined : usageLimit,
        supportedModels: supportedModels ? JSON.stringify(supportedModels) : undefined,
        providerConfig: nextProviderConfig ? JSON.stringify(nextProviderConfig) : undefined,
        updatedAt: new Date(),
      })
      .where(and(eq(aiProvider.id, providerId), supportedProvidersFor(user.id)))

    return c.json({ success: true })
  } catch {
    return c.json({ error: "Failed to update AI provider" }, 500)
  }
})

// Delete AI provider
aiProvidersRouter.delete("/:id", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const providerId = c.req.param("id")
  const user = c.get("user")

  if (!providerId) {
    return c.json({ error: "Provider ID is required" }, 400)
  }

  try {
    await db
      .delete(aiProvider)
      .where(and(eq(aiProvider.id, providerId), supportedProvidersFor(user.id)))

    return c.json({ success: true })
  } catch {
    return c.json({ error: "Failed to delete AI provider" }, 500)
  }
})

// Get specific provider details (without API key)
aiProvidersRouter.get("/:id", async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const providerId = c.req.param("id")
  const user = c.get("user")

  if (!providerId) {
    return c.json({ error: "Provider ID is required" }, 400)
  }

  const provider = await db
    .select({
      id: aiProvider.id,
      provider: aiProvider.provider,
      providerUserId: aiProvider.providerUserId,
      keyLabel: aiProvider.keyLabel,
      keyHash: aiProvider.keyHash,
      isActive: aiProvider.isActive,
      isDefault: aiProvider.isDefault,
      usageLimit: aiProvider.usageLimit,
      usageRemaining: aiProvider.usageRemaining,
      currentUsage: aiProvider.currentUsage,
      createdAt: aiProvider.createdAt,
      updatedAt: aiProvider.updatedAt,
      lastUsedAt: aiProvider.lastUsedAt,
      supportedModels: aiProvider.supportedModels,
      providerConfig: aiProvider.providerConfig,
    })
    .from(aiProvider)
    .where(and(eq(aiProvider.id, providerId), supportedProvidersFor(user.id)))
    .limit(1)
    .get()

  if (!provider) {
    return c.json({ error: "Provider not found" }, 404)
  }

  return c.json({
    provider: {
      ...provider,
      createdAt: provider.createdAt.toISOString(),
      updatedAt: provider.updatedAt.toISOString(),
      lastUsedAt: provider.lastUsedAt?.toISOString() || null,
      supportedModels: parseStoredModels(provider.supportedModels),
      providerConfig: provider.providerConfig ? JSON.parse(provider.providerConfig) : null,
    },
  })
})

// Exchange OpenRouter OAuth code for API key
aiProvidersRouter.post(
  "/openrouter/exchange",
  async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
    const user = c.get("user")

    try {
      const body = await c.req.json()
      const { code, codeVerifier, codeChallengeMethod } = body

      if (!code) {
        return c.json({ error: "Authorization code is required" }, 400)
      }

      // Exchange code for API key with OpenRouter
      const exchangeResponse = await fetch("https://openrouter.ai/api/v1/auth/keys", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          code,
          code_verifier: codeVerifier,
          code_challenge_method: codeChallengeMethod,
        }),
      })

      if (!exchangeResponse.ok) {
        const _errorText = await exchangeResponse.text()
        return c.json({ error: "Failed to exchange code with OpenRouter" }, 400)
      }

      const { key, user_id } = (await exchangeResponse.json()) as { key: string; user_id: string }

      if (!key) {
        return c.json({ error: "No API key received from OpenRouter" }, 400)
      }

      // Check if user already has an OpenRouter provider
      const existingProvider = await db
        .select({ id: aiProvider.id })
        .from(aiProvider)
        .where(and(eq(aiProvider.userId, user.id), eq(aiProvider.provider, "openrouter")))
        .limit(1)
        .get()

      const now = new Date()

      if (existingProvider) {
        // Update existing provider
        const encryptedApiKey = await encryptApiKey(key, c.env)
        const keyHash = await hashApiKey(key)

        await db
          .update(aiProvider)
          .set({
            apiKey: encryptedApiKey, // Now encrypted
            keyHash,
            providerUserId: user_id,
            isActive: true,
            updatedAt: now,
          })
          .where(eq(aiProvider.id, existingProvider.id))

        return c.json({ success: true, id: existingProvider.id })
      }
      // Create new provider
      const id = crypto.randomUUID()
      const encryptedApiKey = await encryptApiKey(key, c.env)
      const keyHash = await hashApiKey(key)

      await db.insert(aiProvider).values({
        id,
        userId: user.id,
        provider: "openrouter",
        apiKey: encryptedApiKey, // Now encrypted
        keyHash,
        providerUserId: user_id,
        keyLabel: "OpenRouter",
        isActive: true,
        isDefault: false,
        currentUsage: 0,
        createdAt: now,
        updatedAt: now,
      })

      return c.json({ success: true, id })
    } catch {
      return c.json({ error: "Failed to exchange code" }, 500)
    }
  }
)

// Helper function to get decrypted API key for a provider (for internal use)
export async function getDecryptedApiKey(
  userId: string,
  provider: (typeof SUPPORTED_AI_PROVIDERS)[number],
  env: Env
): Promise<string | null> {
  if (!isSupportedAiProvider(provider)) {
    return null
  }
  const providerRecord = await db
    .select({ apiKey: aiProvider.apiKey })
    .from(aiProvider)
    .where(
      and(
        eq(aiProvider.userId, userId),
        eq(aiProvider.provider, provider),
        eq(aiProvider.isActive, true)
      )
    )
    .limit(1)
    .get()

  if (!providerRecord) {
    return null
  }

  try {
    return await decryptApiKey(providerRecord.apiKey, env)
  } catch {
    // Failed to decrypt - key may be corrupted or encryption key changed
    return null
  }
}

export { aiProvidersRouter }
