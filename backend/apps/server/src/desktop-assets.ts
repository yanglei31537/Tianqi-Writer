import { readdirSync, realpathSync } from "node:fs"
import { extname, join } from "node:path"

const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".webmanifest", "application/manifest+json"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".webp", "image/webp"],
  [".jpg", "image/jpeg"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
  [".wasm", "application/wasm"],
])

// Enumerate the production bundle once. A URL is only a lookup key, never a disk path.
export function desktopAssets(directory: string) {
  const files = new Map<string, string>()
  function collect(folder: string, prefix: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) {
        continue
      }
      const path = join(folder, entry.name)
      const key = `${prefix}/${entry.name}`
      if (entry.isDirectory()) {
        collect(path, key)
        continue
      }
      if (entry.isFile() && contentTypes.has(extname(entry.name))) {
        files.set(key, path)
      }
    }
  }
  collect(realpathSync(directory), "")
  if (!files.has("/index.html")) {
    throw new Error("缺少天启写作助手的界面文件。")
  }
  return (request: Request, pathname: string) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405 })
    }
    const route =
      pathname === "/" ||
      pathname === "/dashboard" ||
      pathname.startsWith("/dashboard/") ||
      pathname.startsWith("/projects/") ||
      pathname.startsWith("/write/")
    const file = files.get(pathname) ?? (route ? files.get("/index.html") : undefined)
    if (!file) {
      return new Response(null, { status: 404 })
    }
    const headers = new Headers({
      "Content-Type": contentTypes.get(extname(file)) ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self'; form-action 'self'",
    })
    return new Response(request.method === "HEAD" ? null : Bun.file(file), { headers })
  }
}
