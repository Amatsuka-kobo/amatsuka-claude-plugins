import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import type { RunState, SubEntry } from "../codiel-state.js"

export interface HookInput {
  session_id?: string
  tool_name?: string
  tool_input?: { command?: string; file_path?: string; [k: string]: unknown }
  transcript_path?: string
  cwd?: string
  agent_id?: string
  agent_type?: string
  stop_hook_active?: boolean
  [k: string]: unknown
}

export async function readStdin(): Promise<HookInput> {
  let data = ""
  for await (const chunk of process.stdin) data += chunk
  return JSON.parse(data) as HookInput
}

export function emit(decision: "deny" | "ask", reason: string): never {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason
      }
    })}\n`
  )
  process.exit(0)
}

// 「意見なし」の素通し。permissionDecision: "allow" は許可システムをバイパスして
// 自動実行になってしまうため、素通しでは何も出力せずに終了する。
export function pass(): never {
  process.exit(0)
}

// 存在する最も近い祖先までを実体のパスにし、残りのセグメントを付け直す。
// まだ無いファイルへの書き込みでも、symlink 越しのパスを worktree の実体のパスと比べられる
function realOrAncestor(p: string): string {
  let cur = path.resolve(p)
  const rest: string[] = []
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest)
    } catch {
      const parent = path.dirname(cur)
      if (parent === cur) return path.resolve(p)
      rest.unshift(path.basename(cur))
      cur = parent
    }
  }
}

// abs か、abs のまだ無い祖先のどれかが、指す先の無い symlink か
export function hasDanglingLink(abs: string): boolean {
  let cur = abs
  for (;;) {
    try {
      if (!fs.lstatSync(cur).isSymbolicLink()) return false
      try {
        fs.realpathSync(cur)
        return false
      } catch {
        return true
      }
    } catch {
      const parent = path.dirname(cur)
      if (parent === cur) return false
      cur = parent
    }
  }
}

// codiel-state だけが書くファイル(state.json とサブの archive/*.json)のパス。
// 大小を区別しない FS に合わせて i を、`ſ`(U+017F)を s とみなす FS に合わせて u を付ける
export const STATE_JSON_PATH_RE =
  /[/\\]\.codiel[/\\]runs[/\\].+[/\\](state\.json|archive[/\\][^/\\]+\.json)$/iu

// Windows で同じファイルを指す別の書き方を、元の名前に直す(#820)。区切りごとに `:` から後ろ
// (`::$DATA`・`::$INDEX_ALLOCATION`)と末尾の `.`・空白を落とし、`.codiel`・`state.json`・`*.json` の
// 短縮名(8.3 形式)を戻す。ほかの OS では別のファイルの名前なので、保護する対象かの判定だけに使う
export function windowsCanonicalPath(abs: string): string {
  // `\\?\C:\` と `C:\` は同じ場所だが、path.relative は別のルートとして比べる
  const p = abs.replace(/^[/\\]{2}[?.][/\\](?=[a-z]:)/i, "")
  const { root } = path.parse(p)
  const rest = p.slice(root.length).replace(/[^/\\]+/g, (seg) => {
    if (seg === "." || seg === "..") return seg
    return seg
      .replace(/:.*$/s, "")
      .replace(/[. ]+$/, "")
      .replace(/^state~\d+\.jso$/i, "state.json")
      .replace(/^codiel~\d+$/i, ".codiel")
      .replace(/~\d+\.jso$/i, ".json")
  })
  return root + rest
}

// p が dir そのものか、その配下か
export function isUnder(p: string, dir: string): boolean {
  const rel = path.relative(dir, p)
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  )
}

// abs が、進みの表に記録したサブ intent の worktree の中か。中なら、そのサブを返す。
// 見分けるのは worktree の記録との照合だけで、パスから slug を読み取らない。
// マージ済みのサブと外したサブは対象にしない。片付けた後の同じパスを、別の単位が使いうるためである
export function subForPath(
  state: RunState,
  mainRoot: string,
  abs: string
): SubEntry | null {
  if (state.mode !== "workflow") return null
  const target = realOrAncestor(abs)
  for (const sub of state.subs ?? []) {
    if (sub.merged || sub.dropped || !sub.worktree) continue
    const wt = realOrAncestor(path.join(mainRoot, sub.worktree))
    const rel = path.relative(wt, target)
    if (
      rel === "" ||
      (rel !== ".." &&
        !rel.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(rel))
    )
      return sub
  }
  return null
}

// 人の判断が要る場面(run を止める・戻り先を決める・adjust に入る)で、エージェントに示す次の手。
// 委譲先の担当とサブは codiel-state stop を行わない契約なので、報告で返させる
export const NOTIFY_HUMAN =
  "人に知らせてください(委譲先の担当とサブは、報告で返してください)"

// PR の作成を許すフェーズの検査。guard-bash が PR を作るコマンドに当てる。
// adjust の間(state が adjust を持つ間)は拒む(1.3 設計書 3.2)。
// 許すときは null、拒むときは理由を返す。
export function ghPostPhaseProblem(
  state: Pick<RunState, "phase" | "phases" | "adjust">
): string | null {
  const phase = state.phase
  if (state.adjust)
    return `adjust の間は PR を作成できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、PR が要るなら、${NOTIFY_HUMAN}`
  const testLoopPassed = state.phases["test-loop"]?.status === "passed"
  return phase === "pr" && testLoopPassed
    ? null
    : `PR 作成は pr フェーズかつ test-loop 合格後のみ可能です(現在: ${phase}, test-loop passed: ${testLoopPassed})。PR は pr フェーズで作成してください。今のフェーズで PR が要るなら、${NOTIFY_HUMAN}`
}

// push と見誤った拒否の書き換え方。hook は迷う書き方を push とみなすので、拒否の理由文に添える
const PUSH_FALSE_POSITIVE_HINT =
  "push のつもりが無いのに拒まれたとき(引用符で囲まない引数や、xargs・find -exec の後ろの語に git と push が並ぶとき、同じコマンドで alias を定義して未知のサブコマンドを呼ぶとき)は、検索の語や引数の値を引用符で囲むか、alias の定義と使用、xargs・find -exec とその前のコマンドを、別の Bash の呼び出しに分けて書き直してください"

// push と、ブランチへの書き込み(gh api など)をフェーズで判定する。workflow フェーズの決まった形の
// push は guard-bash だけが読むので、ここでは扱わない
export function pushPhaseProblem(
  state: Pick<RunState, "phase" | "phases" | "adjust">
): string | null {
  // adjust で入れたコミットを、adjust-end の検査の前に PR へ出させない(1.3 設計書 3.2)
  if (state.adjust)
    return `adjust の間は push できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`
  const phase = state.phase
  return ["pr", "fix-loop", "triage", "finalize"].includes(phase as string) &&
    state.phases["test-loop"]?.status === "passed"
    ? null
    : `push は pr・fix-loop・triage・finalize のフェーズで、test-loop の合格の後にだけ実行できます(現在: ${phase})。今のフェーズで push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`
}

// base と p を結合したパスを、OS が開くときと同じ順で実体へ辿る。`..` を字句で先に畳まず、
// セグメントを前から読み、存在するところまでは realpath で実体にしてから次のセグメントを付ける。
// `alias/../state.json`(alias は別の場所への symlink)を、alias の実体の親の state.json に解く。
// 存在しないセグメントは字句で付け、後ろのセグメントでも(`..` で存在する場所へ戻った後を含め)
// realpath を試し直して最後まで辿る。
export function resolvePhysicalPath(base: string, p: string): string {
  const joined = path.isAbsolute(p) ? p : `${base}${path.sep}${p}`
  // base は絶対パスで渡す。Windows のドライブ名を区切りとして2回つながないよう、ルートを切り離してから辿る
  const { root } = path.parse(joined)
  let cur = path.resolve(base, root)
  for (const seg of joined.slice(root.length).split(/[/\\]+/)) {
    if (seg === "" || seg === ".") continue
    const next = seg === ".." ? path.dirname(cur) : path.join(cur, seg)
    try {
      cur = fs.realpathSync(next)
    } catch {
      cur = next
    }
  }
  return cur
}

// ---------------------------------------------------------------------------
// 文書・設定・ルートの解決
//
// 基準の異なるルートが3つある。文書(ARCHITECTURE.md・intent 文書)は findRepoRoot、
// `.codiel/` の設定とドメインマップは findProjectRoot、hook が探す run は findMainRoot を使う。
// ---------------------------------------------------------------------------

/** 文書のファイル名。リポジトリのルートに置く。 */
export const ARCHITECTURE_PATH = "ARCHITECTURE.md"

export interface DocPaths {
  /** 文書のルート(絶対パス)。git のルートで、git 管理外なら開始ディレクトリ。 */
  docRoot: string
  /** docRoot 直下の ARCHITECTURE.md の絶対パス。無いか使えなければ null。 */
  architecture: string | null
  /** ARCHITECTURE.md があるのに使えない理由。無いだけなら空配列。 */
  warnings: string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// 実体パスへ解決する。解決できない場合(存在しない・権限が無い)は与えられた値をそのまま返す。
function realpathOrSelf(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return dir
  }
}

// 環境変数の PATH の名前と、PATH の値だけを差し替えた環境変数。Windows の名前は Path のことがあるので、
// 大文字小文字を区別せずに探し、元の名前のまま差し替える(同じ名前が2つ並ばないようにする)
function pathKey(): string {
  return (
    Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH"
  )
}

function withPath(value: string): NodeJS.ProcessEnv {
  return { ...process.env, [pathKey()]: value }
}

// `git rev-parse --show-toplevel` を実行して得る。`.git` の手作業探索で代替しない
// (worktree の .git ファイル形式や GIT_CEILING_DIRECTORIES の挙動を再現できないため)。
// git 未インストール(ENOENT)・git 管理外(exit 128)・タイムアウト・その他の非 0 終了は、
// 原因を区別せず「無かった」として扱い、例外を外へ投げない。
export function gitToplevel(cwd: string): string | null {
  return gitRevParse(cwd, ["--show-toplevel"])
}

// linked worktree の中でも、主の作業ツリーのルートを返す(`--git-common-dir` の親)。
// 共有の git ディレクトリが `.git` でない(bare など)ときと、git が無いときは null を返す
export function gitMainToplevel(cwd: string): string | null {
  // --path-format=absolute は git 2.31 から。古い git でも動くよう、相対の値を cwd から解く
  const out = gitRevParse(cwd, ["--git-common-dir"])
  const common = out ? path.resolve(cwd, out) : null
  return common && path.basename(common) === ".git"
    ? path.dirname(common)
    : null
}

function gitRevParse(cwd: string, args: string[]): string | null {
  // git を探す PATH は、自分で絶対パスの要素だけに絞る。空の PATH を Node は「git なし」と扱うが、
  // Bun は既定の PATH で git を起動する。空の要素と相対の要素は cwd の git を起動し得るので外す
  const gitPath = (process.env[pathKey()] ?? "")
    .split(path.delimiter)
    .filter((e) => path.isAbsolute(e))
    .join(path.delimiter)
  if (gitPath === "") return null
  try {
    const res = spawnSync("git", ["rev-parse", ...args], {
      cwd,
      env: withPath(gitPath),
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    })
    if (res.status !== 0) return null
    const out = res.stdout?.trim()
    if (!out) return null
    // --git-common-dir などは、起動した cwd からの相対パスで返ることがある
    return path.resolve(cwd, out)
  } catch {
    return null
  }
}

/**
 * 文書のルート(repoRoot)を返す。`git rev-parse --show-toplevel` を使い、git が無い・git 管理外なら
 * 開始ディレクトリを返す。git が実体パスを返すので、開始ディレクトリも実体パスにしてから使う。
 */
export function findRepoRoot(startDir: string): string {
  const start = realpathOrSelf(path.resolve(startDir))
  return gitToplevel(start) ?? start
}

/**
 * 文書のルートと、その直下の ARCHITECTURE.md のパスを返す。例外を投げない。
 * 実体がリポジトリの外にあるか通常のファイルでなければ、パスを返さずに理由を warnings で返す。
 */
export function resolveDocPaths(startDir: string): DocPaths {
  const docRoot = findRepoRoot(startDir)
  const architecture = path.join(docRoot, ARCHITECTURE_PATH)
  try {
    fs.lstatSync(architecture)
  } catch {
    return { docRoot, architecture: null, warnings: [] }
  }
  try {
    const real = fs.realpathSync(architecture)
    if (isUnder(real, docRoot) && fs.statSync(real).isFile())
      return { docRoot, architecture, warnings: [] }
  } catch {
    // 切れたリンクと循環するリンクも、使えないファイルとして扱う
  }
  return {
    docRoot,
    architecture: null,
    warnings: [
      `${ARCHITECTURE_PATH} の実体が、リポジトリの外にあるか通常のファイルでないため、読みません。`
    ]
  }
}

// config.json を JSON のオブジェクトとして読む。ファイルが無ければ空のオブジェクトを返す
export function readConfigObject(codielRoot: string): Record<string, unknown> {
  const file = path.join(codielRoot, ".codiel", "config.json")
  if (!fs.existsSync(file)) return {}
  let cfg: unknown
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    throw new Error(`${file} を JSON として読めません`)
  }
  if (!isPlainObject(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`)
  return cfg
}

/** domains が null になった理由。 */
export type DomainsUnreadableReason =
  | "domains_missing" // config.json か domains キーが無い
  | "invalid_shape" // 値の形が違う
  | "read_error" // config.json を読めないか、JSON のオブジェクトでない

export interface DomainsRead {
  domains: Record<string, string[]> | null
  /** 読めたときは null。 */
  unreadable: DomainsUnreadableReason | null
}

// ドメイン名をキー、1要素以上の glob の配列を値とする、空でないオブジェクトだけを受け付ける
function isDomains(value: unknown): value is Record<string, string[]> {
  if (!isPlainObject(value)) return false
  const globs = Object.values(value)
  return (
    globs.length > 0 &&
    globs.every(
      (g) =>
        Array.isArray(g) &&
        g.length > 0 &&
        g.every((item) => typeof item === "string")
    )
  )
}

/**
 * `.codiel/config.json` のドメインマップを読む。例外を投げない。
 * 引数は開始ディレクトリで、`.codiel` を持つ最も近い祖先の設定を使う。
 */
export function readDomainsResult(startDir: string): DomainsRead {
  let domains: unknown
  try {
    domains = readConfigObject(findProjectRoot(path.resolve(startDir))).domains
  } catch {
    return { domains: null, unreadable: "read_error" }
  }
  if (domains === undefined)
    return { domains: null, unreadable: "domains_missing" }
  return isDomains(domains)
    ? { domains, unreadable: null }
    : { domains: null, unreadable: "invalid_shape" }
}

// startDir から上方向に `.codiel` ディレクトリを持つ祖先を探す。
// 見つかればそのディレクトリを、見つからなければ startDir をそのまま返す(フォールバック)。
// cwd がプロジェクトルートのサブディレクトリの場合でも、run 探索やフェーズ制御を
// プロジェクトルート基準で行えるようにするためのもの。
// 探しているものが**文書**(ARCHITECTURE)であれば、基準が異なるため findRepoRoot を使う。
export function findProjectRoot(startDir: string): string {
  let dir = startDir
  while (true) {
    if (fs.existsSync(path.join(dir, ".codiel"))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return startDir
    dir = parent
  }
}

// codiel の worktree の置き場(`.codiel/worktrees/`。設計書 §6.6.3)。区切りは `/` と `\` の両方を受ける。
const CODIEL_WORKTREES_RE = /[/\\]\.codiel[/\\]worktrees[/\\]/

/**
 * hook が run を探すルート(メインの作業ツリー)を返す(設計書 §6.8 の (a))。
 *
 * cwd のパスが `/.codiel/worktrees/` を含むなら、最初に現れるその位置より前を返す。
 * worktree の checkout に `.codiel/` の一部がコミットされていると、
 * findProjectRoot は worktree のルートで止まり、メインの run を見つけられないためである。
 * 含まなければ findProjectRoot と同じ値を返す。
 * git は呼ばない。run を始めた作業ツリーが git の linked worktree だと、
 * `git worktree list --porcelain` の先頭のエントリは primary の checkout を指すためである。
 * 返すのはパスの形から切り出した論理パスで、実体化しない。
 */
export function findMainRoot(startDir: string): string {
  const m = CODIEL_WORKTREES_RE.exec(startDir)
  // ルート直下(`/.codiel/worktrees/…`)では空文字列にせず、区切りの 1 文字を返す
  if (m) return startDir.slice(0, m.index) || startDir.slice(0, 1)
  return findProjectRoot(startDir)
}
