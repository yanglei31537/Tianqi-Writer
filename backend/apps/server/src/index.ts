import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"
import { configureD1Database } from "./db"
import { getLocalIdentity } from "./lib/local-user"
import { openApiApp } from "./lib/openapi"
import { apiRouter } from "./routers"
// Import route definitions to register them
import "./routes/health"
import "./routes/user"

interface Env {
  ASSETS?: Fetcher
  CORS_ORIGIN?: string
  DB?: D1Database
}

export const app = new Hono<{ Bindings: Env }>()

const LOCAL_DEVELOPMENT_ORIGINS = [
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "http://localhost:3100",
  "http://127.0.0.1:3100",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
]

app.use(logger())

app.use("/*", async (c, next) => {
  if (c.env?.DB) {
    configureD1Database(c.env.DB)
  }
  await next()
})

// CORS configuration - must be before routes
// CORS using Cloudflare bindings for dynamic allowed origin
app.use("/*", (c, next) => {
  const allowedOrigins = [c.env.CORS_ORIGIN, ...LOCAL_DEVELOPMENT_ORIGINS].filter(
    Boolean
  ) as string[]

  const corsMiddleware = cors({
    origin: (origin) => {
      // Allow same-origin requests (no origin header)
      if (!origin) {
        return origin || undefined
      }
      if (allowedOrigins.includes(origin)) {
        return origin
      }
      return
    },
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "X-OpenWrite-Confirm"],
    credentials: true,
  })

  return corsMiddleware(c, next)
})

// Public health endpoint at root (no auth)
app.get("/health", (c) =>
  c.json({ status: "ok", timestamp: new Date().toISOString(), version: "1.0.0" })
)

// Mount OpenAPI routes first so public endpoints like /api/health are not shadowed
app.route("/api", openApiApp)

// Mount API routes (protected and application-specific)
app.route("/api", apiRouter)

// Legacy API routes (keeping existing functionality)
app.get("/api/health-legacy", (c) => c.json({ status: "ok" }))

app.get("/api/session", async (c) => {
  try {
    const identity = await getLocalIdentity()

    return c.json({
      authenticated: true,
      session: {
        user: identity.user,
      },
    })
  } catch (error) {
    return c.json(
      {
        authenticated: false,
        session: null,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      500
    )
  }
})

app.get("/api/private-data", async (c) => {
  try {
    const identity = await getLocalIdentity()

    return c.json({
      message: "天启写作助手本地工作区",
      user: identity.user,
    })
  } catch {
    return c.json({ error: "Internal server error" }, 500)
  }
})

// Export the Hono app - with run_worker_first: true,
// unhandled routes will fall through to static assets
app.get("*", async (c) => {
  const url = new URL(c.req.url)

  // If this is an API route that wasn't handled above, return 404
  if (url.pathname.startsWith("/api/")) {
    return c.notFound()
  }

  // For SPA: serve static files or fallback to index.html for client-side routing
  try {
    if (!c.env.ASSETS) {
      return c.notFound()
    }
    const assetResponse = await c.env.ASSETS.fetch(c.req.raw)
    return assetResponse
  } catch {
    return c.notFound()
  }
})

export default { fetch: app.fetch }
