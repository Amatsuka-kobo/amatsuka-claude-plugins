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

/** 設定が決めた拡張子を、エラーの文面に載せる形にする。英数字だけのものはそのまま、ほかは JSON の形にする */
function displayExtension(extension: string): string {
  return /^\.[A-Za-z0-9_+-]+$/.test(extension)
    ? extension
    : JSON.stringify(extension)
}

const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]/gu

/**
 * 値を、結果やエラーの文面に載せる JSON にする。
 * JSON.stringify がそのまま出力する文字のうち、行を分けるもの(C1 の制御文字、行と段落の区切り)を \uXXXX に置き換える。
 * リポジトリが決めた値で、文面の行を偽装できなくする
 */
export function safeJson(value: unknown): string {
  return (JSON.stringify(value) ?? "null").replace(
    LINE_BREAKING,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  )
}

/** 文字列を、max 文字で切ってから safeJson にする。設定が決めた長い値で、結果を膨らませない */
export function shortJson(value: string, max = 200): string {
  return safeJson(value.length > max ? `${value.slice(0, max)}…` : value)
}

/** 読み飛ばした設定を、エラーの文面に添える1文にする。無ければ空文字 */
export function unreadableNote(configs: UnreadableConfig[]): string {
  if (configs.length === 0) return ""
  // パスと理由は、リポジトリが決めた文字列を含む。JSON の形にして、行を偽装できなくする
  const list = configs
    .map((c) => `${shortJson(c.path, 500)}: ${shortJson(c.reason, 500)}`)
    .join("; ")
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
      `拡張子 ${JSON.stringify(extension)} に対応する言語サーバーが無い。対応する拡張子: ${supported.map(displayExtension).join(" ")}${unreadableConfigs.length === 0 ? "" : `。${unreadableNote(unreadableConfigs)}`}`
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

// vscode-css-languageservice は、設定の問い合わせに null が返ると、検証の中で例外になる。
// そのとき、言語サーバーは空の診断を返すので、誤りのある CSS が「指摘なし」になる
const CSS_VALIDATE = { validate: true }

/** 設計書の表の順に並べた18件 */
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
  {
    ...def("html", "vscode-html-language-server", ["--stdio"], {
      ".html": "html",
      ".htm": "html"
    }),
    // <style> の中の CSS の検証に使う
    settings: { css: CSS_VALIDATE }
  },
  {
    ...def("css", "vscode-css-language-server", ["--stdio"], {
      ".css": "css",
      ".scss": "scss",
      ".less": "less"
    }),
    settings: { css: CSS_VALIDATE, scss: CSS_VALIDATE, less: CSS_VALIDATE }
  },
  def("json", "vscode-json-language-server", ["--stdio"], {
    ".json": "json",
    ".jsonc": "jsonc"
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
  // setTimeout は、2の31乗ミリ秒以上を、1ミリ秒として扱う
  startupTimeout: z.number().positive().max(2_147_483_647).optional()
})
const fileSchema = z.object({ lspServers: z.record(z.string(), serverSchema) })

/** 設定ファイルの大きさの上限。1MiB */
const MAX_CONFIG_BYTES = 1024 * 1024

/**
 * 設定ファイルの内容を読む。通常のファイルでないものと、上限を超えるものは ConfigError。
 * リポジトリは、FIFO や標準入力へのリンクを設定の位置に置ける。待たされないよう、ブロックしない開き方で種類を確かめてから読む
 */
async function readConfigText(path: string): Promise<string> {
  // O_NOCTTY: 端末デバイスへのリンクを開いても、制御端末として取得しない
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0)
  )
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new ConfigError(path, "通常のファイルでない")
    // 大きさは、読んだバイト数で確かめる。/proc のファイルは、大きさを0と報告して長い内容を返す
    const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        length,
        buffer.length - length,
        length
      )
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > MAX_CONFIG_BYTES)
      throw new ConfigError(path, "1MiB を超えている")
    return buffer.toString("utf8", 0, length)
  } finally {
    await handle.close()
  }
}

/** 設定の形が定めるキー。読み飛ばしの理由には、これ以外のキー名を載せない */
const SCHEMA_KEYS = new Set([
  "lspServers",
  "command",
  "args",
  "extensionToLanguage",
  "env",
  "initializationOptions",
  "settings",
  "startupTimeout"
])

/** 理由に載せる検査の指摘の数 */
const MAX_ISSUES = 5

/**
 * 形の違いを、読み飛ばしの理由にする。
 * ファイルが決めたキー名(サーバー名・拡張子・環境変数の名前)と添字は `*` にし、先頭の数件だけを載せる。
 * 設定が別のファイルへのリンクのとき、その中身が結果に載るのを避ける
 */
function shapeReason(error: z.ZodError): string {
  const shown = error.issues.slice(0, MAX_ISSUES).map((issue) => {
    const where = issue.path
      .map((key) =>
        typeof key === "string" && SCHEMA_KEYS.has(key) ? key : "*"
      )
      .join(".")
    return `${where || "(ルート)"}: ${issue.message}`
  })
  const rest = error.issues.length - shown.length
  return rest > 0 ? `${shown.join("; ")}; ほか${rest}件` : shown.join("; ")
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
    // ENOTDIR は、.claude がディレクトリでないとき。設定が無いのと同じに扱う
    const code = (e as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ENOTDIR") return null
    throw new ConfigError(path, `読み込めない: ${(e as Error).message}`)
  }
  let json: unknown
  try {
    // 先頭の BOM は、除く。Windows のエディタが付けることがある
    json = JSON.parse(text.replace(/^\ufeff/, ""))
  } catch {
    // 例外の文はファイルの先頭を含む。設定が別のファイルへのリンクのとき、その中身を理由に載せない
    throw new ConfigError(path, "JSON として読めない")
  }
  // __proto__ という名前の定義は、形の検査の中で、オブジェクトの原型への代入になって、黙って消える
  const servers = (json as { lspServers?: unknown } | null)?.lspServers
  if (
    typeof servers === "object" &&
    servers !== null &&
    Object.hasOwn(servers, "__proto__")
  )
    throw new ConfigError(
      path,
      "lspServers に、__proto__ という名前の定義がある。別の名前にする"
    )
  let parsed: ReturnType<typeof fileSchema.safeParse>
  try {
    parsed = fileSchema.safeParse(json)
  } catch {
    // 形の違う要素が十数万件あると、検査の中でスタックがあふれる
    throw new ConfigError(path, "定義の形を検査できない")
  }
  if (!parsed.success) throw new ConfigError(path, shapeReason(parsed.error))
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
    } catch (e) {
      if (!(e instanceof TooDeepError)) throw e
      throw new ConfigError(path, "入れ子が深すぎる定義がある")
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

/** サーバー定義の入れ子の上限。定義そのものを0階層と数える */
const MAX_DEPTH = 64

class TooDeepError extends Error {}

/** キーを文字コードの順に並べ、空白を入れない JSON。配列の順は変えない。MAX_DEPTH を超える入れ子は TooDeepError */
function canonicalJson(value: unknown, depth = 0): string {
  if (value !== null && typeof value === "object" && depth > MAX_DEPTH)
    throw new TooDeepError()
  if (Array.isArray(value))
    return `[${value.map((v) => canonicalJson(v, depth + 1)).join(",")}]`
  if (value !== null && typeof value === "object") {
    // オブジェクトを作り直して JSON.stringify に渡すと、整数に見えるキーが数の順に並び替わる
    const o = value as Record<string, unknown>
    const members = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k], depth + 1)}`)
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
