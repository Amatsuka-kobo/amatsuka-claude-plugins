// フォルダの ARCHITECTURE.md の注入の判定と組み立て。入口は inject-folder-context。
// Bash の判定(コマンド中のパス)も、ここの folderArchitecturesFor と buildFolderContext を使う。

import { createHash } from "node:crypto"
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

/** 文書を連結するつなぎ。予算の計算に入れる。 */
const SEPARATOR = "\n"

function isInside(dir: string, target: string): boolean {
  const rel = path.relative(dir, target)
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  )
}

/**
 * 実体パス。まだ無いファイル(Write の作成先など)は、在る祖先まで遡って実体化し、残りを足す。
 * 文書のパスは docRoot を実体化して組み立てるので、比べる前に対象もそろえる。
 */
export function realpathDeepest(absolutePath: string): string {
  const rest: string[] = []
  let current = absolutePath
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest)
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return absolutePath
      rest.unshift(path.basename(current))
      current = parent
    }
  }
}

/**
 * absolutePath を含むフォルダの文書の絶対パス。外側から内側の順に並べる。
 * 文書そのものは含めない(Read なら本文が結果に載り、Edit・Write は guard-docs が拒否する)。
 */
export function folderArchitecturesFor(
  config: ResolvedConfig,
  absolutePath: string
): string[] {
  return config.folderArchitecturePaths
    .filter(
      (doc) => absolutePath !== doc && isInside(path.dirname(doc), absolutePath)
    )
    .sort((a, b) => a.length - b.length)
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
  const name = `${session}__${agent}`.replace(/[^A-Za-z0-9._-]/g, "_")
  return path.join(data, "folder-injected", name)
}

// 記録があれば true。無ければ記録して false を返す。記録できなくても注入は続ける。
// 記録名は文書の絶対パスのハッシュにする。別の文書や別のルートの同じ相対パスと重ならない。
// `wx` で作るので、並列の呼び出しでも記録を作れた 1 つだけが注入する。
function alreadyInjected(dir: string | null, absolute: string): boolean {
  if (dir === null) return false
  const name = createHash("sha256").update(absolute).digest("hex").slice(0, 32)
  const marker = path.join(dir, name)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(marker, "", { flag: "wx" })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return true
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
  return realpathDeepest(path.resolve(cwd, raw))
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
    if (alreadyInjected(dir, absolute)) continue
    const relative = path
      .relative(config.docRoot, absolute)
      .split(path.sep)
      .join("/")
    pending.push({ relative, absolute, doc: file.doc })
  }
  if (pending.length === 0) return null
  const budget = Math.floor(
    (PLATFORM_MAX_CHARS - SEPARATOR.length * (pending.length - 1)) /
      pending.length
  )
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
    .join(SEPARATOR)
}

export function forget(dir: string | null): void {
  if (dir === null) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // 消せなくても次の注入は止めない。
  }
}
