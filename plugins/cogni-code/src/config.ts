import { constants } from "node:fs"
import { open } from "node:fs/promises"
import { homedir } from "node:os"
import { extname, join } from "node:path"
import { z } from "zod"

export type DefinitionSource = "projectLocal" | "project" | "user" | "builtin"

export type ServerDefinition = {
  name: string
  command: string
  args: string[]
  extensionToLanguage: Record<string, string>
  env?: Record<string, string>
  initializationOptions?: unknown
  settings?: unknown
  startupTimeout?: number
  /** どこから読んだか */
  source: DefinitionSource
  /** 読んだ設定ファイルのパス。内蔵の対応表では undefined */
  sourcePath?: string
}

/** 読み飛ばしたプロジェクトの設定 */
export type UnreadableConfig = { path: string; reason: string }

export type ResolvedCandidates = {
  candidates: ServerDefinition[]
  unreadableConfigs: UnreadableConfig[]
}

/** 読み飛ばした設定を、エラーの文面に添える1文にする。無ければ空文字 */
export function unreadableNote(configs: UnreadableConfig[]): string {
  if (configs.length === 0) return ""
  const list = configs.map((c) => `${c.path}: ${c.reason}`).join("; ")
  return `壊れていたために読み飛ばした設定: ${list}`
}

export class ConfigError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string
  ) {
    super(`${path}: ${reason}`)
    this.name = "ConfigError"
  }
}

export class UnsupportedExtensionError extends Error {
  constructor(
    readonly extension: string,
    readonly supported: string[],
    readonly unreadableConfigs: UnreadableConfig[]
  ) {
    super(
      `拡張子 "${extension}" に対応する言語サーバーが無い。対応する拡張子: ${supported.join(" ")}${unreadableConfigs.length === 0 ? "" : `。${unreadableNote(unreadableConfigs)}`}`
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
  ...(startupTimeout === undefined ? {} : { startupTimeout }),
  source: "builtin"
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

/** 設定ファイルの大きさの上限。1MiB */
const MAX_CONFIG_BYTES = 1024 * 1024

/**
 * 設定ファイルの内容を読む。通常のファイルでないものと、上限を超えるものは ConfigError。
 * リポジトリは、FIFO や標準入力へのリンクを設定の位置に置ける。待たされないよう、ブロックしない開き方で種類を確かめてから読む
 */
async function readConfigText(path: string): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new ConfigError(path, "通常のファイルでない")
    if (stat.size > MAX_CONFIG_BYTES)
      throw new ConfigError(path, "1MiB を超えている")
    return await handle.readFile("utf8")
  } finally {
    await handle.close()
  }
}

/** 設定ファイルを読む。無ければ null。キャッシュしない */
async function readConfig(
  path: string,
  source: DefinitionSource
): Promise<ServerDefinition[] | null> {
  let text: string
  try {
    text = await readConfigText(path)
  } catch (e) {
    if (e instanceof ConfigError) throw e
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
  const definitions = Object.entries(parsed.data.lspServers).map(
    ([name, s]): ServerDefinition => ({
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
        : { startupTimeout: s.startupTimeout }),
      source,
      sourcePath: path
    })
  )
  for (const definition of definitions) {
    try {
      // 鍵と表示に使う正規の JSON を作れない定義は、候補にしない
      canonicalDefinition(definition)
    } catch {
      throw new ConfigError(path, `${definition.name}: 入れ子が深すぎる`)
    }
  }
  return definitions
}

/**
 * 個人用 → プロジェクト → ユーザー → 内蔵の順に並べる。同じ名前の定義も、置き換えずにすべて残す。
 * 壊れたプロジェクトの設定は0件として扱い、unreadableConfigs に入れる。壊れたユーザーの設定は ConfigError を投げる
 */
async function loadAll(
  locations: ConfigLocations
): Promise<{ all: ServerDefinition[]; unreadableConfigs: UnreadableConfig[] }> {
  const unreadableConfigs: UnreadableConfig[] = []
  /** 無ければ null。壊れていれば読み飛ばして [] */
  const readProject = async (
    path: string,
    source: DefinitionSource
  ): Promise<ServerDefinition[] | null> => {
    try {
      return await readConfig(path, source)
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      unreadableConfigs.push({ path: e.path, reason: e.reason })
      return []
    }
  }
  let local: ServerDefinition[] = []
  for (const p of locations.projectLocal) {
    // 壊れたファイルも「存在する」ので、メインの worktree のものへは進まない
    const r = await readProject(p, "projectLocal")
    if (r) {
      local = r
      break
    }
  }
  const project =
    locations.project === undefined
      ? []
      : ((await readProject(locations.project, "project")) ?? [])
  const user = (await readConfig(locations.user, "user")) ?? []
  return {
    all: [...local, ...project, ...user, ...BUILTIN_SERVERS],
    unreadableConfigs
  }
}

/**
 * file の拡張子に対応する候補を優先順に返す。同じ名前の定義も、置き換えずにすべて返す。
 * 候補が無ければ UnsupportedExtensionError。読み飛ばした設定があれば、そのエラーに載せる
 */
export async function resolveCandidates(
  file: string,
  locations: ConfigLocations
): Promise<ResolvedCandidates> {
  const { all, unreadableConfigs } = await loadAll(locations)
  const ext = extname(file)
  const candidates = all.filter((d) =>
    Object.hasOwn(d.extensionToLanguage, ext)
  )
  if (candidates.length === 0) {
    const supported = [
      ...new Set(all.flatMap((d) => Object.keys(d.extensionToLanguage)))
    ].sort()
    throw new UnsupportedExtensionError(ext, supported, unreadableConfigs)
  }
  return { candidates, unreadableConfigs }
}

/** キーを文字コードの順に並べ、空白を入れない JSON。配列の順は変えない */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (value !== null && typeof value === "object") {
    // オブジェクトを作り直して JSON.stringify に渡すと、整数に見えるキーが数の順に並び替わる
    const o = value as Record<string, unknown>
    const members = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    return `{${members.join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

/**
 * サーバー定義の正規の JSON。name を含み、source と sourcePath は含めない。
 * オブジェクトのキーを文字コードの順に並べ、空白を入れない。配列の順は変えない
 */
export function canonicalDefinition(def: ServerDefinition): string {
  return canonicalJson({
    name: def.name,
    command: def.command,
    args: def.args,
    extensionToLanguage: def.extensionToLanguage,
    env: def.env,
    initializationOptions: def.initializationOptions,
    settings: def.settings,
    startupTimeout: def.startupTimeout
  })
}

/** プロジェクトの設定とプロジェクトの個人用の設定から読んだ定義なら true */
export function needsApproval(def: ServerDefinition): boolean {
  return def.source === "projectLocal" || def.source === "project"
}

/** def の extensionToLanguage から、file の拡張子の言語 ID を引く */
export function languageIdOf(def: ServerDefinition, file: string): string {
  const ext = extname(file)
  if (!Object.hasOwn(def.extensionToLanguage, ext)) {
    throw new UnsupportedExtensionError(
      ext,
      Object.keys(def.extensionToLanguage),
      []
    )
  }
  return def.extensionToLanguage[ext]
}
