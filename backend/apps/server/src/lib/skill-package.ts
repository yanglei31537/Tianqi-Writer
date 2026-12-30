import { type UnzipFileInfo, unzipSync } from "fflate"
import { parse as parseYaml } from "yaml"

const FRONTMATTER_PATTERN = /^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*\r?$/m
const STARTS_FRONTMATTER = /^---[ \t]*\r?\n/
const MAIN_FILE = /(?:^|\/)skill\.md$/i
const TEXT_FILE = /\.(?:md|markdown|mdx|txt|json|jsonl|ya?ml|toml|csv|tsv|xml|rst)$/i
const IGNORED_PATH = /(?:^|\/)(?:\.|__MACOSX(?:\/|$)|scripts?(?:\/|$)|node_modules(?:\/|$))/i
const POLICY_FILE = /^agents\/openai\.ya?ml$/i
const LEADING_RELATIVE = /^\.\//
const BAD_PATH = /[\p{Cc}:*?"<>|]/u
const SOURCE_EXTENSION = /\.(?:zip|skill|md|txt|json|ya?ml)$/i
const NUL = String.fromCharCode(0)
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024
const MAX_FILES = 200
const MAX_ONE_FILE_BYTES = 4 * 1024 * 1024
const MAX_METADATA = 32_768
export const MAX_SKILL_INSTRUCTIONS = 100_000

const CAPABILITY_PATTERNS: [string, RegExp][] = [
  ["file_read", /(?:^|[^a-z])file_read(?:[^a-z]|$)/i],
  ["file_write", /(?:^|[^a-z])file_write(?:[^a-z]|$)/i],
  ["web_search", /(?:^|[^a-z])web_search(?:[^a-z]|$)/i],
  ["material_save", /(?:^|[^a-z])material_save(?:[^a-z]|$)/i],
  ["question", /(?:^|[^a-z])question(?:[^a-z]|$)/i],
  ["create_project", /(?:^|[^a-z])create_project(?:[^a-z]|$)/i],
  ["shell", /(?:^|[^a-z])shell(?:[^a-z]|$)/i],
  ["script", /(?:^|[^a-z])script(?:[^a-z]|$)/i],
]

export interface ParsedSkillFile {
  content: string
  encoding: "utf8"
  mimeType: string
  path: string
  size: number
}

export interface ParsedSkillPackage {
  description: string
  files: ParsedSkillFile[]
  instructions: string
  manifest: Record<string, unknown>
  name: string
  sourceFormat: string
  sourceName: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function decode(bytes: Uint8Array): string {
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    if (!content.includes(NUL)) {
      return content
    }
  } catch {
    // Report a consistent validation error for binary and malformed text.
  }
  throw new Error("技能指令和参考文件须使用 UTF-8 纯文本")
}

function textFile(path: string, bytes: Uint8Array): ParsedSkillFile {
  const extension = path.split(".").at(-1)?.toLowerCase()
  const mime: Record<string, string> = {
    md: "text/markdown",
    json: "application/json",
    yaml: "application/yaml",
    yml: "application/yaml",
  }
  return {
    content: decode(bytes),
    encoding: "utf8",
    mimeType: mime[extension || ""] || "text/plain",
    path,
    size: bytes.byteLength,
  }
}

// Paths are database keys only. Never resolve them against the host filesystem.
export function safeSkillPath(raw: string): string | null {
  const path = raw.replaceAll("\\", "/").replace(LEADING_RELATIVE, "")
  if (path.length > 360 || BAD_PATH.test(path)) {
    return null
  }
  const invalid = path
    .split("/")
    .some(
      (part) => !part || part === "." || part === ".." || part.trim() !== part || part.endsWith(".")
    )
  return invalid ? null : path
}

export function isSkillResource(path: string): boolean {
  return (
    !!safeSkillPath(path) &&
    TEXT_FILE.test(path) &&
    !MAIN_FILE.test(path) &&
    !IGNORED_PATH.test(path) &&
    !POLICY_FILE.test(path)
  )
}

function decodeMetadata(text: string, format: "json" | "yaml" = "yaml") {
  try {
    const value: unknown =
      format === "json" ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 0 })
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return record(value)
    }
  } catch {
    // Reject invalid opt-out metadata instead of silently making a skill automatic.
  }
  throw new Error("技能说明格式不正确，请检查 JSON 或 YAML")
}

function parseFrontmatter(markdown: string) {
  const text = markdown.trim()
  if (!STARTS_FRONTMATTER.test(text)) {
    return { body: text, metadata: {} }
  }
  const match = FRONTMATTER_PATTERN.exec(text)
  if (!match || match[1].length > MAX_METADATA) {
    throw new Error("SKILL.md 顶部的说明过长或缺少结束标记")
  }
  return {
    body: text.slice(match[0].length).trim(),
    metadata: match[1].trim() ? decodeMetadata(match[1]) : {},
  }
}

function policyRequiresManual(metadata: Record<string, unknown>) {
  const disabled = metadata["disable-model-invocation"] ?? metadata.disable_model_invocation
  const allowed = metadata.allow_implicit_invocation ?? metadata["allow-implicit-invocation"]
  // Unknown values must not turn an explicit restriction into auto-use.
  return (
    (disabled !== undefined &&
      disabled !== false &&
      stringField(disabled).toLowerCase() !== "false") ||
    (allowed !== undefined && allowed !== true && stringField(allowed).toLowerCase() !== "true")
  )
}

export function manualOnlyLocked(manifest: Record<string, unknown>) {
  return (
    manifest.manualOnlyLocked === true ||
    [manifest, record(manifest.policy), record(manifest.metadata)].some(policyRequiresManual)
  )
}

export function readSkillManifest(value: string | null) {
  if (!value) {
    return {}
  }
  try {
    const data: unknown = JSON.parse(value)
    return data && typeof data === "object" && !Array.isArray(data)
      ? record(data)
      : { manualOnlyLocked: true }
  } catch {
    return { manualOnlyLocked: true }
  }
}

// Older imports stored the original manifest or Codex policy as an ordinary
// bundled file. Recover only its invocation policy without changing the database.
export function legacyPolicyPath(
  manifest: Record<string, unknown>,
  format: string,
  source: string | null
) {
  if (manifest.packageVersion === 2 || !Array.isArray(manifest.files)) {
    return
  }
  const entry = stringField(manifest.entry)
  const prefix = entry.slice(0, entry.lastIndexOf("/") + 1)
  const standalone = format === "yaml" || format === "json"
  for (const file of manifest.files.slice(0, MAX_FILES)) {
    if (file?.encoding !== "utf8" || typeof file.path !== "string" || !safeSkillPath(file.path)) {
      continue
    }
    const policy = file.path.startsWith(prefix) && POLICY_FILE.test(file.path.slice(prefix.length))
    if (standalone ? file.path === source : policy) {
      return file.path as string
    }
  }
}

export function legacyManualOnly(content: string | undefined, format: string) {
  if (!content || content.length > MAX_ONE_FILE_BYTES) {
    return true
  }
  try {
    const metadata = decodeMetadata(content, format === "json" ? "json" : "yaml")
    return metadata.manualOnly === true || manualOnlyLocked(metadata)
  } catch {
    return true
  }
}

function textList(values: unknown[]): string[] {
  const terms = values
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .map(stringField)
    .filter(Boolean)
    .map((term) => term.slice(0, 80))
  return [...new Set(terms)].slice(0, 20)
}

export function skillTriggers(metadata: Record<string, unknown>) {
  const nested = record(metadata.metadata)
  return textList([metadata.triggers, metadata.keywords, nested.triggers, nested.keywords])
}

function buildSkill(input: {
  body: string
  metadata: Record<string, unknown>
  files: ParsedSkillFile[]
  sourceName: string
  sourceFormat: string
  policy?: Record<string, unknown>
}): ParsedSkillPackage {
  const { body, metadata, files, sourceName, sourceFormat, policy = {} } = input
  const fallback = sourceName.replace(SOURCE_EXTENSION, "")
  const name =
    stringField(metadata.name) || stringField(record(policy.interface).display_name) || fallback
  const description =
    stringField(metadata.description) || stringField(record(policy.interface).short_description)
  if (
    !(name && body) ||
    name.length > 80 ||
    body.length > MAX_SKILL_INSTRUCTIONS ||
    BAD_NAME.test(name)
  ) {
    throw new Error("技能名称须为 1 到 80 个字符，正文指令须为 1 到 100000 个字符")
  }
  const capabilities = CAPABILITY_PATTERNS.filter(([, pattern]) =>
    pattern.test(files[0].content)
  ).map(([label]) => label)
  const locked = manualOnlyLocked(metadata) || manualOnlyLocked(policy)
  return {
    name,
    description: description.slice(0, 1024) || "从技能包导入的写作技能",
    instructions: body,
    files,
    sourceName,
    sourceFormat,
    manifest: {
      packageVersion: 2,
      name,
      description: description.slice(0, 1024),
      capabilities: textList([...capabilities, metadata.capabilities]),
      triggers: skillTriggers(metadata),
      manualOnly: locked || metadata.manualOnly === true,
      manualOnlyLocked: locked,
      entry: files[0].path,
      files: files.map(({ path, encoding, size, mimeType }) => ({
        path,
        encoding,
        size,
        mimeType,
      })),
    },
  }
}

export const BAD_NAME = /\p{Cc}/u

function fromMarkdown(
  main: ParsedSkillFile,
  sourceName: string,
  sourceFormat: string,
  resources: ParsedSkillFile[] = []
) {
  const policies = resources.filter((file) => POLICY_FILE.test(file.path))
  if (policies.length > 1) {
    throw new Error("技能包内只能有一份 agents/openai.yaml")
  }
  const policy = policies[0]
  if (policy && policy.size > MAX_METADATA) {
    throw new Error("agents/openai.yaml 文件过长")
  }
  return buildSkill({
    ...parseFrontmatter(main.content),
    files: [main, ...resources.filter((file) => isSkillResource(file.path))],
    sourceName,
    sourceFormat,
    policy: policy ? decodeMetadata(policy.content) : undefined,
  })
}

class ArchiveValidationError extends Error {}

function invalidSize(size: number, original: number, method: number) {
  return (
    size > MAX_ARCHIVE_BYTES || original > MAX_ONE_FILE_BYTES || (method === 0 && original !== size)
  )
}

// fflate invokes filter before allocation and inflation. Limit file counts and sizes
// from the central directory even for files we will discard.
function archiveFilter() {
  const paths = new Set<string>()
  let totalBytes = 0
  let entries = 0
  return ({ name, size, originalSize, compression }: UnzipFileInfo) => {
    entries++
    const directory = name.endsWith("/") || name.endsWith("\\")
    if (entries > MAX_FILES * 2) {
      throw new ArchiveValidationError("压缩包中的文件和目录过多")
    }
    if (name === "./") {
      return false
    }
    const path = safeSkillPath(directory ? name.slice(0, -1) : name)
    if (!path || path === "__proto__") {
      throw new ArchiveValidationError("技能包包含不安全路径")
    }
    if (directory) {
      return false
    }
    const key = path.normalize("NFC").toLowerCase()
    if (paths.has(key) || paths.size >= MAX_FILES) {
      throw new ArchiveValidationError("技能包不能有重复路径，文件数量不能超过 200 个")
    }
    paths.add(key)
    if (invalidSize(size, originalSize, compression)) {
      throw new ArchiveValidationError("技能包内单个文件不能超过 4MB，请检查压缩包")
    }
    totalBytes += originalSize
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new ArchiveValidationError("技能包解压后不能超过 20MB")
    }
    return TEXT_FILE.test(path) && !IGNORED_PATH.test(path)
  }
}

function parseArchive(bytes: Uint8Array, fileName: string, sourceFormat: string) {
  let archive: Record<string, Uint8Array>
  try {
    archive = unzipSync(bytes, { filter: archiveFilter() })
  } catch (error) {
    if (error instanceof ArchiveValidationError) {
      throw error
    }
    throw new Error("无法解压技能包，请确认它是有效的 ZIP 文件")
  }
  const files = Object.entries(archive).map(([path, value]) => ({
    path: safeSkillPath(path) ?? "",
    value,
  }))
  const entries = files.filter((item) => MAIN_FILE.test(item.path))
  if (entries.length !== 1) {
    throw new Error("每个技能包须包含且仅包含一个 SKILL.md")
  }
  const entry = entries[0]
  const root = entry.path.slice(0, -"SKILL.md".length)
  const resources = files
    .filter((item) => item !== entry && item.path.startsWith(root))
    .map((item) => textFile(item.path.slice(root.length), item.value))
  return fromMarkdown(textFile("SKILL.md", entry.value), fileName, sourceFormat, resources)
}

function parseManifest(bytes: Uint8Array, fileName: string, format: "json" | "yaml") {
  const metadata = decodeMetadata(decode(bytes), format)
  const body = stringField(metadata.instructions) || stringField(metadata.prompt)
  if (!body) {
    throw new Error("技能说明缺少 instructions 或 prompt")
  }
  return buildSkill({
    body,
    metadata,
    sourceName: fileName,
    sourceFormat: format,
    files: [textFile("SKILL.md", new TextEncoder().encode(body))],
  })
}

export async function parseSkillPackage(file: File): Promise<ParsedSkillPackage> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error("技能文件不能超过 8MB")
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const fileName = file.name
  if (safeSkillPath(fileName) !== fileName || fileName.includes("/")) {
    throw new Error("技能文件名包含不安全路径")
  }
  const extension = fileName.split(".").at(-1)?.toLowerCase()
  if (extension === "zip" || (extension === "skill" && bytes[0] === 80 && bytes[1] === 75)) {
    return parseArchive(bytes, fileName, extension)
  }
  if (bytes.length > MAX_ONE_FILE_BYTES) {
    throw new Error("单个技能文件不能超过 4MB")
  }
  if (extension === "md" || extension === "txt" || extension === "skill") {
    return fromMarkdown(textFile("SKILL.md", bytes), fileName, extension)
  }
  if (extension === "json" || extension === "yaml" || extension === "yml") {
    return parseManifest(bytes, fileName, extension === "json" ? "json" : "yaml")
  }
  throw new Error("支持 .zip、.skill、.md、.txt、.json、.yaml 和 .yml")
}
