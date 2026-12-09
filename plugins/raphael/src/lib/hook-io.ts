import fs from "node:fs"
import path from "node:path"
import type { HookInput } from "./types.js"

// Grok Build のツール名。引数の名前(command・file_path・old_string・new_string)は
// Claude Code と同じなので、名前だけを読み替える。
const GROK_TOOL_NAMES: Record<string, string> = {
  run_terminal_command: "Bash",
  write: "Write",
  search_replace: "Edit"
}

/** ハーネスごとに違うツール名を、Claude Code の名前に揃える。 */
export function normalizeHookInput(input: HookInput): HookInput {
  const name =
    typeof input.tool_name === "string"
      ? GROK_TOOL_NAMES[input.tool_name]
      : undefined
  return name ? { ...input, tool_name: name } : input
}

export function readStdinSync(): HookInput | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(0, "utf8"))
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? normalizeHookInput(value as HookInput)
      : null
  } catch {
    return null
  }
}

export function resolveProjectDir(input: HookInput): string {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()
}

// Hook の失敗はセッションを止めない。ログ不能時も同様に無視する。
export function logError(
  projectDir: string,
  context: string,
  error: unknown
): void {
  try {
    const logDir = path.join(projectDir, ".raphael", "log")
    fs.mkdirSync(logDir, { recursive: true })
    const message =
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    fs.appendFileSync(
      path.join(logDir, "errors.log"),
      `${new Date().toISOString()} [${context}] ${message}\n`
    )
  } catch {
    // Logging must never affect hook execution.
  }
}
