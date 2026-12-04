import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { extname, join } from "node:path"
import { z } from "zod"

export type ServerDefinition = {
  name: string
  command: string
  args: string[]
  extensionToLanguage: Record<string, string>
  env?: Record<string, string>
  initializationOptions?: unknown
  settings?: unknown
  startupTimeout?: number
}

export class ConfigError extends Error {
  constructor(
    readonly path: string,
    reason: string
  ) {
    super(`${path}: ${reason}`)
    this.name = "ConfigError"
  }
}

export class UnsupportedExtensionError extends Error {
  constructor(
    readonly extension: string,
    readonly supported: string[]
  ) {
    super(
      `拡張子 "${extension}" に対応する言語サーバーが無い。対応する拡張子: ${supported.join(" ")}`
    )
    this.name = "UnsupportedExtensionError"
  }
}

/** typescript と同じ拡張子の対応 */
const TS_EXT: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact"
}

const def = (
  name: string,
  command: string,
  args: string[],
  extensionToLanguage: Record<string, string>,
  startupTimeout?: number
): ServerDefinition => ({
  name,
  command,
  args,
  extensionToLanguage,
  ...(startupTimeout === undefined ? {} : { startupTimeout })
})

/** 設計書の表の順に並べた19件 */
export const BUILTIN_SERVERS: readonly ServerDefinition[] = [
  def("tsc", "tsc", ["--lsp", "--stdio"], TS_EXT),
  def("typescript", "typescript-language-server", ["--stdio"], TS_EXT),
  def("vtsls", "vtsls", ["--stdio"], TS_EXT),
  def("clangd", "clangd", ["--background-index"], {
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".hxx": "cpp",
    ".C": "cpp",
    ".H": "cpp"
  }),
  def("csharp-ls", "csharp-ls", [], { ".cs": "csharp" }),
  def("gopls", "gopls", [], { ".go": "go" }),
  def("jdtls", "jdtls", [], { ".java": "java" }, 120000),
  def(
    "kotlin-lsp",
    "kotlin-lsp",
    ["--stdio"],
    { ".kt": "kotlin", ".kts": "kotlin" },
    120000
  ),
  def("lua", "lua-language-server", [], { ".lua": "lua" }),
  def("intelephense", "intelephense", ["--stdio"], { ".php": "php" }),
  def("pyright", "pyright-langserver", ["--stdio"], {
    ".py": "python",
    ".pyi": "python"
  }),
  def("ruby-lsp", "ruby-lsp", [], {
    ".rb": "ruby",
    ".rake": "ruby",
    ".gemspec": "ruby",
    ".ru": "ruby",
    ".erb": "erb"
  }),
  def("rust-analyzer", "rust-analyzer", [], { ".rs": "rust" }),
  def("sourcekit-lsp", "sourcekit-lsp", [], { ".swift": "swift" }),
  def("html", "vscode-html-language-server", ["--stdio"], {
    ".html": "html",
    ".htm": "html"
  }),
  def("css", "vscode-css-language-server", ["--stdio"], {
    ".css": "css",
    ".scss": "scss",
    ".less": "less"
  }),
  def("json", "vscode-json-language-server", ["--stdio"], {
    ".json": "json",
    ".jsonc": "jsonc"
  }),
  def("markdown", "vscode-markdown-language-server", ["--stdio"], {
    ".md": "markdown"
  }),
  def("bash", "bash-language-server", ["start"], {
    ".sh": "shellscript",
    ".bash": "shellscript"
  })
]

export type ConfigLocations = {
  projectLocal: string[]
  /** プロジェクトの設定を信頼しないワークスペースでは undefined */
  project: string | undefined
  user: string
}

/**
 * projectLocal は [<root>/.claude/cogni-code.local.json, <mainWorktree>/.claude/cogni-code.local.json]。最初に存在するものだけを読む。
 * trusted が false のワークスペースでは、プロジェクトの2つの設定を読まない。設定の command をそのまま起動するためである。
 */
export function configLocations(
  root: string,
  mainWorktree: string,
  env: NodeJS.ProcessEnv,
  trusted: boolean
): ConfigLocations {
  const userDir = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")
  const user = join(userDir, "cogni-code.json")
  if (!trusted) return { projectLocal: [], project: undefined, user }
  return {
    projectLocal: [
      join(root, ".claude", "cogni-code.local.json"),
      join(mainWorktree, ".claude", "cogni-code.local.json")
    ],
    project: join(root, ".claude", "cogni-code.json"),
    user
  }
}

// 表に無いキーは zod が捨てる
const serverSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  extensionToLanguage: z
    .record(z.string().startsWith("."), z.string())
    .refine((m) => Object.keys(m).length > 0, "extensionToLanguage が空"),
  env: z.record(z.string(), z.string()).optional(),
  initializationOptions: z.unknown().optional(),
  settings: z.unknown().optional(),
  startupTimeout: z.number().positive().optional()
})
const fileSchema = z.object({ lspServers: z.record(z.string(), serverSchema) })

/** 設定ファイルを読む。無ければ null。キャッシュしない */
async function readConfig(path: string): Promise<ServerDefinition[] | null> {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new ConfigError(path, `読み込めない: ${(e as Error).message}`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    throw new ConfigError(path, `JSON として読めない: ${(e as Error).message}`)
  }
  const parsed = fileSchema.safeParse(json)
  if (!parsed.success) {
    const reason = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(ルート)"}: ${i.message}`)
      .join("; ")
    throw new ConfigError(path, reason)
  }
  return Object.entries(parsed.data.lspServers).map(([name, s]) => ({
    name,
    command: s.command,
    args: s.args ?? [],
    extensionToLanguage: s.extensionToLanguage,
    ...(s.env === undefined ? {} : { env: s.env }),
    ...(s.initializationOptions === undefined
      ? {}
      : { initializationOptions: s.initializationOptions }),
    ...(s.settings === undefined ? {} : { settings: s.settings }),
    ...(s.startupTimeout === undefined
      ? {}
      : { startupTimeout: s.startupTimeout })
  }))
}

/** 個人用 → プロジェクト → ユーザー → 内蔵の順に並べ、同名は先に出た(優先の高い)定義だけを残す */
async function loadAll(
  locations: ConfigLocations
): Promise<ServerDefinition[]> {
  let local: ServerDefinition[] = []
  for (const p of locations.projectLocal) {
    const r = await readConfig(p)
    if (r) {
      local = r
      break
    }
  }
  const sources = [
    local,
    locations.project === undefined
      ? []
      : ((await readConfig(locations.project)) ?? []),
    (await readConfig(locations.user)) ?? [],
    BUILTIN_SERVERS
  ]
  const seen = new Set<string>()
  const all: ServerDefinition[] = []
  for (const d of sources.flat()) {
    if (seen.has(d.name)) continue
    seen.add(d.name)
    all.push(d)
  }
  return all
}

/** file の拡張子に対応する候補を優先順に返す。1件以上。無ければ UnsupportedExtensionError */
export async function resolveCandidates(
  file: string,
  locations: ConfigLocations
): Promise<ServerDefinition[]> {
  const all = await loadAll(locations)
  const ext = extname(file)
  const found = all.filter((d) => Object.hasOwn(d.extensionToLanguage, ext))
  if (found.length === 0) {
    const supported = [
      ...new Set(all.flatMap((d) => Object.keys(d.extensionToLanguage)))
    ].sort()
    throw new UnsupportedExtensionError(ext, supported)
  }
  return found
}

/** def の extensionToLanguage から、file の拡張子の言語 ID を引く */
export function languageIdOf(def: ServerDefinition, file: string): string {
  const ext = extname(file)
  if (!Object.hasOwn(def.extensionToLanguage, ext)) {
    throw new UnsupportedExtensionError(
      ext,
      Object.keys(def.extensionToLanguage)
    )
  }
  return def.extensionToLanguage[ext]
}
