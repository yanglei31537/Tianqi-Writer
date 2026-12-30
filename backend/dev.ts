import { resolve } from "node:path"

// This entry point is deliberately independent of any installed desktop instance.
const home = resolve(
  import.meta.dir,
  ".dev-data",
  process.env.OPENWRITE_SAMPLE_PREVIEW === "1" ? "preview" : "."
)
Object.assign(process.env, {
  TIANQI_HOME: home,
  OPENWRITE_API_PORT: "32201",
  TIANQI_LOCAL_HOME: home,
  OPENWRITE_LOCAL_RUNTIME_PORT: "32202",
  OPENWRITE_ISOLATED_DEV: "1",
})
for (const name of [
  "OPENWRITE_UI_DIR",
  "TAVILY_API_KEY",
  "SEARXNG_URL",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
]) {
  delete process.env[name]
}
if (process.argv.includes("--runtime")) {
  await import("./apps/local-runtime/src/index")
} else {
  await import("./apps/server/src/local")
}
