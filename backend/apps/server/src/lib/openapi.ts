import { OpenAPIHono } from "@hono/zod-openapi"
import { Scalar } from "@scalar/hono-api-reference"

interface Env {
  ASSETS: Fetcher
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  CORS_ORIGIN: string
}

// Create OpenAPI-enabled Hono app
const openApiApp = new OpenAPIHono<{ Bindings: Env }>()

// Configure OpenAPI documentation
openApiApp.doc("/openapi.json", {
  openapi: "3.0.0",
  info: {
    version: "1.0.0",
    title: "天启写作助手 API",
    description: "天启写作助手 API 文档",
  },
  servers: [
    {
      url: "/api",
      description: "天启写作助手 API 服务器",
    },
  ],
})

// Add Scalar API reference UI
openApiApp.get(
  "/docs",
  Scalar({
    url: "/api/openapi.json",
  })
)

export { openApiApp }
