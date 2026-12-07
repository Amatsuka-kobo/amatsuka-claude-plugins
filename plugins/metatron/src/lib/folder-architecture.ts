// フォルダの ARCHITECTURE.md の注入の判定と組み立て。入口は inject-folder-context。
// Bash の判定(コマンド中のパス)も、ここの folderArchitecturesFor と buildFolderContext を使う。

import fs from "node:fs"
import path from "node:path"
import {
  type ArchitectureDocument,
  readArchitectureFile
} from "./architecture.js"
import type { ResolvedConfig } from "./config.js"
import type { HookInput } from "./hook-input.js"
import { fitToBudget, PLATFORM_MAX_CHARS } from "./render-architecture.js"

const MAIN_AGENT = "main"

/** absolutePath を含むフォルダの文書の絶対パス。外側から内側の順に並べる。 */
export function folderArchitecturesFor(
  config: ResolvedConfig,
  absolutePath: string
): string[] {
  return config.folderArchitecturePaths
    .filter((doc) => {
      const rel = path.relative(path.dirname(doc), absolutePath)
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
    })
    .sort((a, b) => a.length - b.length)
}

function safeName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_")
}

/** その会話の記録の置き場。データ領域が無いときは null。 */
export function markerDir(
  env: NodeJS.ProcessEnv,
  input: HookInput
): string | null {
  const data = env.CLAUDE_PLUGIN_DATA
  if (typeof data !== "string" || data === "") return null
  const session =
    typeof input.session_id === "string" && input.session_id !== ""
      ? input.session_id
      : "unknown"
  const agent =
    typeof input.agent_id === "string" && input.agent_id !== ""
      ? input.agent_id
      : MAIN_AGENT
  return path.join(data, "folder-injected", safeName(`${session}__${agent}`))
}

// 記録があれば true。無ければ記録して false を返す。記録できなくても注入は続ける。
function alreadyInjected(dir: string | null, relative: string): boolean {
  if (dir === null) return false
  const marker = path.join(dir, safeName(relative))
  try {
    if (fs.existsSync(marker)) return true
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(marker, "")
  } catch {
    // 記録できなくても注入は続ける。
  }
  return false
}

export function targetPath(input: HookInput, cwd: string): string | null {
  const toolInput = input.tool_input
  if (typeof toolInput !== "object" || toolInput === null) return null
  const { file_path, notebook_path } = toolInput as Record<string, unknown>
  const raw = typeof file_path === "string" ? file_path : notebook_path
  if (typeof raw !== "string" || raw === "") return null
  return path.resolve(cwd, raw)
}

/** absolutePaths に当たるフォルダの文書のうち、まだ注入していないものの本文。無ければ null。 */
export function buildFolderContext(
  config: ResolvedConfig,
  absolutePaths: readonly string[],
  dir: string | null
): string | null {
  const docs = [
    ...new Set(absolutePaths.flatMap((p) => folderArchitecturesFor(config, p)))
  ].sort((a, b) => a.length - b.length)
  const pending: {
    relative: string
    absolute: string
    doc: ArchitectureDocument
  }[] = []
  for (const absolute of docs) {
    const file = readArchitectureFile(absolute)
    if (!file.exists || file.text.trim() === "") continue
    const relative = path
      .relative(config.docRoot, absolute)
      .split(path.sep)
      .join("/")
    if (alreadyInjected(dir, relative)) continue
    pending.push({ relative, absolute, doc: file.doc })
  }
  if (pending.length === 0) return null
  const budget = Math.floor(PLATFORM_MAX_CHARS / pending.length)
  const guide = (relative: string): string =>
    [
      `# metatron: ${relative}`,
      "",
      `以下は ${path.posix.dirname(relative)}/ の技術的前提である。前提として読むだけにし、直接編集しない。`
    ].join("\n")
  return pending
    .map((p) =>
      fitToBudget(guide(p.relative), p.relative, p.absolute, p.doc, budget)
    )
    .join("\n")
}

export function forget(dir: string | null): void {
  if (dir === null) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // 消せなくても次の注入は止めない。
  }
}
