// フォルダの ARCHITECTURE.md の注入の判定と組み立て。入口は inject-folder-context。
// Bash の判定(コマンド中のパス)も、ここの folderArchitecturesFor と buildFolderContext を使う。

import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  type ArchitectureDocument,
  readArchitectureFile
} from "./architecture.js"
import { pathsInCommand } from "./bash-paths.js"
import type { ResolvedConfig } from "./config.js"
import type { HookInput } from "./hook-input.js"
import { outsideRootWarning } from "./inside-root.js"
import { patchPaths } from "./patch-paths.js"
import { fitToBudget, PLATFORM_MAX_CHARS } from "./render-architecture.js"

const MAIN_AGENT = "main"

/** 文書を連結するつなぎ。予算の計算に入れる。 */
const SEPARATOR = "\n"

// target が dir そのものでも中とみなす(Bash の `cd pkg` や `ls pkg`)。
function isInside(dir: string, target: string): boolean {
  const rel = path.relative(dir, target)
  return (
    rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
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
 * 文書そのものは含めない(Read なら本文が結果に載り、書き換える前には Read が要る)。
 */
export function folderArchitecturesFor(
  config: ResolvedConfig,
  absolutePath: string,
  reals: ReadonlyMap<string, string> = documentRealpaths(config)
): string[] {
  // 挙げたフォルダと、文書の実体のフォルダのどちらかに当たれば対象にする。
  // 挙げたフォルダ自体がシンボリックリンクのときは実体の方で、文書だけがリンクのときは挙げた方で当たる。
  return config.folderArchitecturePaths
    .filter((doc) => {
      const real = reals.get(doc) ?? doc
      if (absolutePath === real || absolutePath === doc) return false
      return (
        isInside(path.dirname(real), absolutePath) ||
        isInside(path.dirname(doc), absolutePath)
      )
    })
    .sort((a, b) => a.length - b.length)
}

/** 挙げた文書のパスから実体パスへの対応。挙げたフォルダ自体がシンボリックリンクのこともある。 */
function documentRealpaths(config: ResolvedConfig): Map<string, string> {
  return new Map(
    config.folderArchitecturePaths.map((doc) => [doc, realpathDeepest(doc)])
  )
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

// 記録を作る。注入済みなら "injected"、作れたら記録のパス、作れなければ null を返す。
// 記録名は文書の絶対パスのハッシュにする。別の文書や別のルートの同じ相対パスと重ならない。
// `wx` で作るので、並列の呼び出しでも記録を作れた 1 つだけが注入する。
// 記録できなくても注入は続ける(null)。
function mark(
  dir: string | null,
  absolute: string
): "injected" | string | null {
  if (dir === null) return null
  const name = createHash("sha256").update(absolute).digest("hex").slice(0, 32)
  const marker = path.join(dir, name)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(marker, "", { flag: "wx" })
    return marker
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return "injected"
    return null
  }
}

/** シェルのコマンドを実行するツール。run_terminal_command は Grok Build のツール名。 */
const SHELL_TOOLS = new Set(["Bash", "run_terminal_command"])

/**
 * ツールが扱うパスの実体。シェルのツールはコマンド中のパスに見える語、
 * Codex CLI の apply_patch はパッチの文面のパス、ほかは file_path か notebook_path か target_file。
 * target_file は、Grok Build の read_file が使う。
 */
export function targetPaths(input: HookInput, cwd: string): string[] {
  const toolInput = input.tool_input
  if (typeof toolInput !== "object" || toolInput === null) return []
  const { file_path, notebook_path, target_file, command } =
    toolInput as Record<string, unknown>
  if (typeof input.tool_name === "string" && SHELL_TOOLS.has(input.tool_name)) {
    return typeof command === "string"
      ? pathsInCommand(command, cwd).map(realpathDeepest)
      : []
  }
  if (input.tool_name === "apply_patch") {
    return typeof command === "string"
      ? patchPaths(command).map((p) => realpathDeepest(path.resolve(cwd, p)))
      : []
  }
  const raw = [file_path, notebook_path, target_file].find(
    (v) => typeof v === "string"
  )
  if (typeof raw !== "string" || raw === "") return []
  return [realpathDeepest(path.resolve(cwd, raw))]
}

/**
 * absolutePaths に当たるフォルダの文書のうち、まだ注入していないものの本文(無ければ null)と、
 * 実体がリポジトリの外にあるため注入しなかった文書の警告。
 */
export function buildFolderContext(
  config: ResolvedConfig,
  absolutePaths: readonly string[],
  dir: string | null,
  subagent: boolean
): { content: string | null; warnings: string[] } {
  const reals = documentRealpaths(config)
  const docs = [
    ...new Set(
      absolutePaths.flatMap((p) => folderArchitecturesFor(config, p, reals))
    )
  ].sort((a, b) => a.length - b.length)
  const pending: {
    relative: string
    absolute: string
    doc: ArchitectureDocument
  }[] = []
  const created: string[] = []
  const warnings: string[] = []
  try {
    for (const absolute of docs) {
      const relative = path
        .relative(config.docRoot, absolute)
        .split(path.sep)
        .join("/")
      const file = readArchitectureFile(absolute, config.docRoot)
      if (file.outside) {
        // 警告はその会話で 1 回だけ出す(記録できないときは毎回出す)。記録は注入と別の名前にし、
        // 会話の途中でリンクを直したら次の操作で注入する。
        if (mark(dir, `${absolute}\0outside`) !== "injected")
          warnings.push(outsideRootWarning(relative))
        continue
      }
      if (!file.exists || file.text.trim() === "") continue
      const marker = mark(dir, absolute)
      if (marker === "injected") continue
      if (marker !== null) created.push(marker)
      pending.push({ relative, absolute, doc: file.doc })
    }
    return {
      content: pending.length === 0 ? null : render(pending, subagent),
      warnings
    }
  } catch (error) {
    // 組み立てに失敗したら記録を戻す。記録だけが残ると、その会話では二度と注入されない。
    for (const marker of created) fs.rmSync(marker, { force: true })
    throw error
  }
}

// サブエージェントは承認を得られないので、更新を始めさせず報告させる。
function guide(relative: string, subagent: boolean): string {
  const update = subagent
    ? "前提として読み、更新が必要なら依頼元に報告する。"
    : "更新は、Skill ツールで metatron:updating-architecture を起動して行う。"
  return [
    `# metatron: ${relative}`,
    "",
    `以下は ${path.posix.dirname(relative)}/ の技術的前提である。${update}`
  ].join("\n")
}

// 全文のまま合計が上限に収まるなら、そのまま載せる。収まらないときだけ上限を文書の数で等分する。
function render(
  pending: readonly {
    relative: string
    absolute: string
    doc: ArchitectureDocument
  }[],
  subagent: boolean
): string {
  const each = (budget: number): string =>
    pending
      .map((p) =>
        fitToBudget(
          guide(p.relative, subagent),
          p.relative,
          p.absolute,
          p.doc,
          budget
        )
      )
      .join(SEPARATOR)
  const full = each(PLATFORM_MAX_CHARS)
  if (full.length <= PLATFORM_MAX_CHARS) return full
  return each(
    Math.floor(
      (PLATFORM_MAX_CHARS - SEPARATOR.length * (pending.length - 1)) /
        pending.length
    )
  )
}

export function forget(dir: string | null): void {
  if (dir === null) return
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // 消せなくても次の注入は止めない。
  }
}
