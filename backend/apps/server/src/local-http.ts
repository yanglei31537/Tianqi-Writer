import { desktopAssets } from "./desktop-assets"
import { app } from "./index"

export function serveLocalApi(port: number, bindings: { CORS_ORIGIN: string }) {
  const assets = process.env.OPENWRITE_UI_DIR ? desktopAssets(process.env.OPENWRITE_UI_DIR) : null
  const localOrigin = `http://127.0.0.1:${port}`
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    idleTimeout: 60,
    fetch(request, server) {
      const path = new URL(request.url).pathname
      if (assets) {
        const origin = request.headers.get("origin")
        if (
          request.headers.get("host") !== `127.0.0.1:${port}` ||
          (origin && origin !== localOrigin)
        ) {
          return new Response(null, { status: 403 })
        }
        if (path !== "/health" && path !== "/api" && !path.startsWith("/api/")) {
          return assets(request, path)
        }
      }
      // The provider may be silent between chunks. Client disconnects still
      // propagate through request.signal and cancel the upstream fetch.
      if (
        path === "/api/ai/chat/stream" ||
        path === "/api/ai/compose/stream" ||
        path.endsWith("/voice/transcribe")
      ) {
        server.timeout(request, 0)
      }
      return app.fetch(request, assets ? { ...bindings, CORS_ORIGIN: localOrigin } : bindings)
    },
  })
}
