import { AsyncLocalStorage } from "node:async_hooks"
import { fileURLToPath } from "node:url"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { createJevCall, describeJevError, type JevCall } from "../jev/client.js"

export type ErrorKind =
  | "not_configured"
  | "api_error"
  | "budget_exceeded"
  | "invalid_input"
  | "playwright_missing"
  | "browser_failed"
  | "setup_failed"
  | "request_failed"

export type ErrorBody = {
  error: {
    kind: ErrorKind
    message: string
    errorClass?: string
    status?: number
    requestId?: string
  }
}

export type ToolResponse = {
  [key: string]: unknown
  content: Array<{ type: "text"; text: string }>
  isError?: boolean
}

export function toResponse(result: unknown): ToolResponse {
  return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] }
}

export function errorResponse(
  kind: ErrorKind,
  message: string,
  extra?: { errorClass?: string; status?: number; requestId?: string }
): ToolResponse {
  return {
    ...toResponse({ error: { kind, message, ...extra } }),
    isError: true
  }
}

export function jevErrorResponse(err: unknown): ToolResponse {
  const error = describeJevError(err)
  return errorResponse("api_error", error.message, error)
}

export function notConfiguredResponse(): ToolResponse {
  return errorResponse(
    "not_configured",
    "Set TYPESAFE_API_KEY in the environment and restart the server."
  )
}

export const thresholdsSchema = z
  .object({
    satisfied: z.number().gt(0).lt(1).default(0.8),
    unsatisfied: z.number().gt(0).lt(1).default(0.2)
  })
  .default({ satisfied: 0.8, unsatisfied: 0.2 })
  .describe(
    "Probability cutoffs: at or above satisfied is satisfied, at or below unsatisfied is unsatisfied, anything between is uncertain. unsatisfied must be lower than satisfied."
  )

export const evidenceSchema = z
  .enum(["always", "on_failure", "none"])
  .default("always")
  .describe(
    "When to keep evidence files under .jevriel/runs. Use none when secrets are typed or sent; on_failure still keeps files for runs that do not pass."
  )
export const nameSchema = z
  .string()
  .optional()
  .describe(
    "Name of the feature or screen under test, used to group evidence. Use ASCII letters, digits, '.', '_' and '-'; other characters are dropped. Without a name, runs are grouped by URL (by host only for the API tools)."
  )

export function resolveProjectDir(
  env: NodeJS.ProcessEnv,
  cwd: () => string
): string {
  return env.CLAUDE_PROJECT_DIR ?? cwd()
}

export type ToolDeps = {
  jev: JevCall
  env: NodeJS.ProcessEnv
  projectDir: string
  now: () => Date
  httpFetch: typeof fetch
}

/** 実行中のツールの呼び出しで決めた、プロジェクトのディレクトリ */
const projectScope = new AsyncLocalStorage<string | undefined>()

/** obj.projectDir を、読むたびに get を呼ぶ形にする。スプレッドで写すと値に固定されるので、写した後に当て直す */
export function withProjectDir<T extends { projectDir: string }>(
  obj: T,
  get: () => string
): T {
  return Object.defineProperty(obj, "projectDir", {
    get,
    enumerable: true,
    configurable: true
  })
}

export function createToolDeps(env: NodeJS.ProcessEnv): ToolDeps {
  const fallback = resolveProjectDir(env, () => process.cwd())
  return withProjectDir(
    {
      jev: createJevCall({ apiKey: env.TYPESAFE_API_KEY }),
      env,
      projectDir: fallback,
      now: () => new Date(),
      httpFetch: fetch
    },
    // ツールの呼び出しで決まっていればそれを使い、無ければ起動時の値を使う
    () => projectScope.getStore() ?? fallback
  )
}

/** MCP クライアントから、プロジェクトのディレクトリを決めるための情報 */
export type ProjectDirSource = {
  env: NodeJS.ProcessEnv
  /** initialize でクライアントが名乗った名前 */
  clientName: string | undefined
  /** クライアントが roots の能力を宣言しているか */
  rootsSupported: boolean
  /** roots/list の結果の URI */
  listRoots: () => Promise<string[]>
  /** ツールの呼び出しに付いた _meta */
  meta: Record<string, unknown> | undefined
}

/** ホストを持たない file: の URI をパスにする。それ以外は undefined */
function localPath(uri: unknown): string | undefined {
  if (typeof uri !== "string") return undefined
  try {
    const url = new URL(uri)
    if (url.protocol !== "file:" || url.hostname !== "") return undefined
    return fileURLToPath(url)
  } catch {
    return undefined
  }
}

/**
 * ツールの呼び出しごとに、クライアントが示すプロジェクトのディレクトリを決める。上から順に当てる。
 * - CLAUDE_PROJECT_DIR があれば undefined を返し、起動時の値を使わせる
 * - クライアントが roots を宣言していれば、roots/list の最初のディレクトリ
 * - クライアントが Codex なら、呼び出しに付くサンドボックスの作業ディレクトリ
 * どれでも決まらなければ undefined を返し、起動時の値(作業ディレクトリ)を使わせる
 */
export async function clientProjectDir(
  source: ProjectDirSource
): Promise<string | undefined> {
  if (source.env.CLAUDE_PROJECT_DIR) return undefined
  if (source.rootsSupported) {
    try {
      for (const uri of await source.listRoots()) {
        const dir = localPath(uri)
        if (dir) return dir
      }
    } catch {
      // roots/list が失敗したら、起動時の値を使う
    }
    return undefined
  }
  if (source.clientName?.toLowerCase().startsWith("codex")) {
    const state = source.meta?.["codex/sandbox-state"]
    if (typeof state === "object" && state !== null)
      return localPath((state as Record<string, unknown>).sandboxCwd)
  }
  return undefined
}

type ToolCallback = (
  args: unknown,
  extra: { _meta?: Record<string, unknown> }
) => unknown

/**
 * この後に server へ登録するツールを、呼び出しごとに決めたプロジェクトのディレクトリの中で実行させる。
 * ツールを登録する前に呼ぶ
 */
export function scopeProjectDir(
  server: McpServer,
  resolve: (
    meta: Record<string, unknown> | undefined
  ) => Promise<string | undefined>
): void {
  const target = server as unknown as {
    registerTool: (name: string, config: unknown, cb: ToolCallback) => unknown
  }
  const register = target.registerTool.bind(server)
  target.registerTool = (name, config, cb) =>
    register(name, config, async (args, extra) =>
      projectScope.run(await resolve(extra?._meta), () => cb(args, extra))
    )
}
