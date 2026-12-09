// ハーネスごとに違うツールの名前と引数の形を吸収する。
// - Claude Code: Write・Edit は file_path を持つ。シェルは Bash。
// - Grok Build: write・search_replace は file_path を持つ。シェルは run_terminal_command。
// - Codex CLI: 作成も編集も apply_patch で行い、パスは command のパッチの文面にある。シェルは Bash。
import path from "node:path"
import type { HookInput } from "./hook-io.js"

/** 1つのファイルへの書き込み。 */
export type WriteTarget = {
  /** 絶対パス */
  filePath: string
  /** ファイルの全体を書いたか(作成を含む)。false は部分の編集 */
  whole: boolean
  oldString?: string
  newString?: string
}

const WHOLE_TOOLS = new Set(["Write", "write"])
const EDIT_TOOLS = new Set(["Edit", "search_replace"])
const SHELL_TOOLS = new Set(["Bash", "run_terminal_command"])

const PATCH_FILE = /^\*\*\* (Add|Update) File: (.+)$/
const PATCH_MOVE = /^\*\*\* Move to: (.+)$/

/** シェルのコマンドを実行するツールか。 */
export function isShellTool(toolName: unknown): boolean {
  return typeof toolName === "string" && SHELL_TOOLS.has(toolName)
}

// パッチの文面から、作った・書き換えたファイルを取り出す。消したファイルは対象にしない。
// 名前を変えたファイルは、書き込み後に在るパスで返す。
function patchTargets(patch: string, cwd: string): WriteTarget[] {
  const targets: WriteTarget[] = []
  for (const line of patch.split(/\r?\n/)) {
    const file = PATCH_FILE.exec(line)
    if (file) {
      targets.push({
        filePath: path.resolve(cwd, (file[2] as string).trim()),
        whole: file[1] === "Add"
      })
      continue
    }
    const moved = PATCH_MOVE.exec(line)
    const last = targets.at(-1)
    if (moved && last)
      last.filePath = path.resolve(cwd, (moved[1] as string).trim())
  }
  return targets
}

/** 入力が書き込みのツールの呼び出しなら、書いたファイルを返す。そうでなければ空の配列を返す。 */
export function writeTargets(
  input: HookInput,
  projectDir: string
): WriteTarget[] {
  const name = input.tool_name
  const toolInput = input.tool_input
  if (typeof name !== "string" || !toolInput) return []
  const cwd =
    typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : projectDir
  if (name === "apply_patch")
    return typeof toolInput.command === "string"
      ? patchTargets(toolInput.command, cwd)
      : []
  if (!WHOLE_TOOLS.has(name) && !EDIT_TOOLS.has(name)) return []
  const filePath = toolInput.file_path
  if (typeof filePath !== "string" || filePath === "") return []
  const oldString = toolInput.old_string
  const newString = toolInput.new_string
  return [
    {
      filePath: path.resolve(cwd, filePath),
      whole: WHOLE_TOOLS.has(name),
      ...(typeof oldString === "string" && typeof newString === "string"
        ? { oldString, newString }
        : {})
    }
  ]
}
