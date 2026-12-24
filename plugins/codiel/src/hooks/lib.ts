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
// realpath を試し直して最後まで辿る。metatron の同種の関数とは独立に持つ。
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
// 文書パスの解決(ファイル契約 §2・§3 の独立実装)
//
// 規則の正本は `harness-docs/design/2026-08-16-file-contract-freeze.md` の
// §2(設定スキーマ)と §3(ルート解決とパス解決の規則)。metatron が
// 同じ規則の写しを独立に持つ。2 プラグインは互いのインストールパスを解決できないため、
// ソースを共有せず同じ規則を独立に実装する。ここを変えたら契約 §14 の実装間一致テストを通す。
//
// codiel は基準の異なる 2 つのルート概念を持つ。関数名で区別し、混同しない。
// 文書(ARCHITECTURE)の解決には findDocRoot を、codiel 固有資産
// (`.codiel/runs` 等)の解決には findProjectRoot を使う。どちらを使うかは
// 「探しているものが文書か codiel 資産か」で決まる。同じ「ルート」という語で
// 2 つの異なる基準を指していたことが、パス解決の不整合の温床であった。
// ---------------------------------------------------------------------------

export const DOC_CONFIG_FILENAME = "metatron.config.json"
export const DOC_CONFIG_SUPPORTED_VERSION = 1
/** 既定の正本と、フォルダごとの文書のファイル名。 */
export const ARCHITECTURE_PATH = "ARCHITECTURE.md"
/** 設定の document で選べる正本の名前。どれも docRoot 直下のファイルを指す。 */
const DOCUMENT_NAMES: readonly string[] = [
  ARCHITECTURE_PATH,
  "CLAUDE.md",
  "AGENTS.md"
]
/** metatron 0.6.3 までの既定の配置。paths.architecture に挙げていなければ、移動の警告を出す。 */
export const LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md"

export interface DocPaths {
  /** 契約 §3 規則 1 で解決したルート(絶対パス)。 */
  docRoot: string
  /** 正本(docRoot 直下の、設定の document が選ぶ文書)の絶対パス。 */
  architecture: string
  /**
   * 既定値へ落とした理由・設定を読めなかった理由(契約 §2・§3 規則 3)。
   * 空配列が正常。「設定ファイルが無い」は正常な状態なので警告にしない。
   * metatron は ResolvedConfig.warnings で同じ理由を返す。
   * 2 実装で「警告が出るか出ないか」と件数を揃える。
   */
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

/**
 * 設定ファイルと ARCHITECTURE の本文。実体が docRoot の中の通常のファイルでなければ null
 * (外を指す symlink の先は読まない)。metatron の loadConfig・readDocument と同じ規則の独立した実装である。
 * 開けないときは例外を投げる。
 */
function readTextInside(configPath: string, docRoot: string): string | null {
  let real: string
  try {
    real = fs.realpathSync(configPath)
    const relative = path.relative(fs.realpathSync(docRoot), real)
    if (
      relative === "" ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return null
    }
    // metatron の realFileInside と同じく、開く前に通常のファイルかを確かめる。
    if (!fs.statSync(real).isFile()) return null
  } catch {
    return null
  }
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  let fd: number
  try {
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return null
    throw error
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true })
    if (!opened.isFile() || !isOpenedAt(real, fd, opened)) return null
    return fs.readFileSync(fd, "utf8")
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * 開いたもの(fd)が、今も実体パス real にある同じファイルか。O_NOFOLLOW は最後の要素しか守らず、
 * 親のディレクトリのリンクはたどる。metatron の readRealFile と同じ規則の独立した実装である。
 * ponytail: macOS と Windows では照合のたびに入れ替える競合が残る。Linux は /proc でカーネルに聞く。
 */
function isOpenedAt(
  real: string,
  fd: number,
  opened: { dev: bigint; ino: bigint }
): boolean {
  try {
    const now = fs.statSync(real, { bigint: true })
    return (
      now.dev === opened.dev &&
      now.ino === opened.ino &&
      fs.realpathSync(real) === real &&
      // 上の2つは別々の時点のパスを見る。間で親のディレクトリを戻されると両方を通る。
      (process.platform !== "linux" ||
        fs.readlinkSync(`/proc/self/fd/${fd}`) === real)
    )
  } catch {
    return false
  }
}

// リンクの値の区切り。POSIX では `\` はファイル名の文字である。
const LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/

/**
 * target がリンクをたどって行き着く先が docRoot の実体の中か。まだ無い部分や切れたリンクも判定する。
 * metatron の pathInside と同じ規則の独立した実装である。たどったリンクが 40 を超えたとき、
 * 実在しない要素の後に `..` があるとき、判定できないときは false(外として扱う)。
 */
function targetInsideDocRoot(target: string, docRoot: string): boolean {
  // realpath と同じく、要素を前から 1 つずつ処理する。まだ無い要素からは、残りを名前のまま付ける。
  const resolve = (p: string): string => {
    const absolute = path.resolve(p)
    let resolved = path.parse(absolute).root
    const pending = absolute
      .slice(resolved.length)
      .split(LINK_SEPARATOR)
      .reverse()
    let missing = false
    let links = 0
    while (pending.length > 0) {
      const segment = pending.pop() as string
      if (segment === "" || segment === ".") continue
      if (segment === "..") {
        if (missing) throw new Error("ENOENT")
        resolved = path.dirname(resolved)
        continue
      }
      const next = path.join(resolved, segment)
      if (missing) {
        resolved = next
        continue
      }
      let stat: fs.Stats
      try {
        stat = fs.lstatSync(next)
      } catch {
        missing = true
        resolved = next
        continue
      }
      if (!stat.isSymbolicLink()) {
        resolved = next
        continue
      }
      links++
      if (links > 40) throw new Error("ELOOP")
      const link = fs.readlinkSync(next)
      const linkRoot = path.parse(link).root
      if (linkRoot !== "") resolved = path.resolve(linkRoot)
      const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR)
      for (let k = parts.length - 1; k >= 0; k--)
        pending.push(parts[k] as string)
    }
    return resolved
  }
  try {
    const relative = path.relative(fs.realpathSync(docRoot), resolve(target))
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative))
    )
  } catch {
    return false
  }
}

function existsSafe(target: string): boolean {
  try {
    return fs.existsSync(target)
  } catch {
    return false
  }
}

function hasDocConfig(dir: string): boolean {
  return existsSafe(path.join(dir, DOC_CONFIG_FILENAME))
}

// git を実行できないときの境界。worktree の `.git` はファイルなので、種別を問わない。
function existsGit(dir: string): boolean {
  return existsSafe(path.join(dir, ".git"))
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

// 契約 §3 規則 1 の段 2。必ず `git rev-parse --show-toplevel` を実行して得る。
// `.git` の手作業探索で代替しない(worktree の .git ファイル形式や
// GIT_CEILING_DIRECTORIES の挙動を再現できず、実装間で結果が割れるため)。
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
 * 契約 §3 規則 1: 文書のルート解決。
 *
 * 1. `metatron.config.json` を持つ最も近い祖先ディレクトリ(開始ディレクトリ自身を含み、git の
 *    toplevel より上は見ない)
 * 2. 無ければ `git rev-parse --show-toplevel`
 * 3. それも無ければ開始ディレクトリ
 *
 * 探索の前に開始ディレクトリを `fs.realpathSync` で実体パスへ解決する。段 2 が実体パスを
 * 返すため、段 1 を文字列操作だけで辿るとシンボリックリンク越しの起動で両者が別の
 * ディレクトリ木を辿り、実装間で docRoot が食い違う。
 *
 * 段 1 の探索は git の toplevel(段 2 の値)で打ち切る。親リポジトリの中に置いた
 * worktree が、親の設定ファイルを拾って親の文書を docRoot にしないためである。
 * リポジトリの外に置いた設定ファイルは拾わない。
 * git を実行できないときは、`.git`(ディレクトリかファイル)を持つディレクトリを境界にする。
 * 開始ディレクトリに設定ファイルがあれば、git を実行せずにそこを返す。
 *
 * codiel 固有資産のルートを探すときは findProjectRoot を使う(基準が異なる)。
 */
export function findDocRoot(startDir?: string): string {
  const start = realpathOrSelf(path.resolve(startDir ?? process.cwd()))

  // 段 1 の最初の候補で決まるときは git を実行しない。
  if (hasDocConfig(start)) return start

  const top = gitToplevel(start)

  // 段 1: 開始ディレクトリから祖先を辿る。git の toplevel 自身も候補に含め、その先へは
  // 進まない。git を実行できないときは `.git` を持つディレクトリで打ち切る。
  let dir = start
  while (true) {
    if (hasDocConfig(dir)) return dir
    if (top ? dir === top : existsGit(dir)) break
    const parent = path.dirname(dir)
    // ファイルシステムのルートに達したら打ち切る。
    if (parent === dir) break
    dir = parent
  }

  // 段 2
  if (top) return top

  // 段 3
  return start
}

/**
 * intent 文書(`docs/intents/`)の基準になる repoRoot を返す(設計書 §6.3.1。設定を持たない)。
 *
 * `git rev-parse --show-toplevel` を使い、git が無い・git 管理外なら開始ディレクトリを返す
 * (findDocRoot の、設定ファイルが無いときの解決と同じ扱い)。git が実体パスを返すので、
 * 開始ディレクトリも実体パスにしてから使う。文書ルート(findDocRoot)と codiel 資産のルート
 * (findProjectRoot)とは基準が異なる。
 */
export function findRepoRoot(startDir: string): string {
  const start = realpathOrSelf(path.resolve(startDir))
  return gitToplevel(start) ?? start
}

// Windows で書かれた設定を POSIX 上でも同じに解釈するため、区切りを "/" に寄せてから判定する。
function normalizeSeparators(value: string): string {
  return value.replace(/\\/g, "/")
}

// プラットフォームに依らず絶対パスとみなす形:
// POSIX の先頭 "/"、Windows のドライブレター、UNC。
function looksAbsolute(value: string): boolean {
  return (
    path.isAbsolute(value) ||
    /^[A-Za-z]:\//.test(value) ||
    value.startsWith("//")
  )
}

// 契約 §3 規則 2・規則 3。1 要素の検査。
// 絶対パスとルート外への脱出は拒否し、**理由を呼び出し元へ返して**(warnings へ積む)その要素だけ捨てる。
function resolveConfiguredPath(
  docRoot: string,
  raw: unknown,
  label: string,
  warnings: string[]
): string | null {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} が空でない文字列でないため、この要素を無視します。`)
    return null
  }

  const value = normalizeSeparators(raw)
  if (looksAbsolute(value)) {
    warnings.push(`${label} が絶対パス(${raw})のため、この要素を無視します。`)
    return null
  }

  const absolute = path.resolve(docRoot, value)
  const relative = path.relative(docRoot, absolute)
  const escapes =
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  if (escapes) {
    warnings.push(
      `${label} がルート外(${raw})を指すため、この要素を無視します。`
    )
    return null
  }

  return absolute
}

// paths.architecture(文字列か配列)をフォルダごとの文書の絶対パスの一覧にする。
// 無効な要素は捨てて理由を積む。正本と同じパスと重複は除く。
function resolveFolderArchitectures(
  docRoot: string,
  raw: unknown,
  warnings: string[]
): string[] {
  if (raw === undefined) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const root = path.resolve(docRoot, ARCHITECTURE_PATH)
  const result: string[] = []
  items.forEach((item, index) => {
    const label = Array.isArray(raw)
      ? `paths.architecture[${index}]`
      : "paths.architecture"
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings)
    if (absolute === null) return
    // フォルダごとの文書は ARCHITECTURE.md に限る(metatron と同じ規則)。
    if (path.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(
        `${label} のファイル名が ${ARCHITECTURE_PATH} でない(${String(item)})ため、この要素を無視します。`
      )
      return
    }
    if (absolute === root || result.includes(absolute)) return
    result.push(absolute)
  })
  return result
}

function isFileSafe(target: string): boolean {
  try {
    return fs.statSync(target).isFile()
  } catch {
    return false
  }
}

function sameFile(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b)
  } catch {
    return false
  }
}

// paths.architecture のうち、ファイル名が ARCHITECTURE.md でないために外した要素の絶対パス。
// CLAUDE.md・AGENTS.md・CLAUDE.local.md は移す候補にしない。
// 警告は resolveFolderArchitectures が積むので、ここでは積まない。metatron と同じ規則である。
function renamedFolders(docRoot: string, raw: unknown): string[] {
  if (raw === undefined) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const result: string[] = []
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", [])
    if (absolute === null) continue
    const name = path.basename(absolute)
    if (name === ARCHITECTURE_PATH) continue
    if (
      ["claude.md", "agents.md", "claude.local.md"].includes(name.toLowerCase())
    )
      continue
    if (!result.includes(absolute)) result.push(absolute)
  }
  return result
}

// ルートへの移動を促す警告。次のどちらかに当たる文書を挙げて 1 件だけ積む。
// - docs/ARCHITECTURE.md があり、paths.architecture に挙げていない。
//   ただし、正本か挙げた文書と同じ実体(移した後に残したリンクなど)のときは除く。
// - ルートに ARCHITECTURE.md が無く、paths.architecture に挙げた文書がある。ファイル名が
//   ARCHITECTURE.md でないために外した要素(metatron 0.6 までの独自の名前の正本)も含める。
// metatron の config.ts が同じ規則を独立に持つ。警告の有無と件数を揃える。
function migrationWarning(
  docRoot: string,
  folders: string[],
  warnings: string[],
  renamed: string[] = []
): void {
  const root = path.resolve(docRoot, ARCHITECTURE_PATH)
  const legacy = path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH)
  const candidates: string[] = []
  if (
    isFileSafe(legacy) &&
    !folders.includes(legacy) &&
    ![root, ...folders].some((p) => isFileSafe(p) && sameFile(legacy, p))
  ) {
    candidates.push(legacy)
  }
  if (!isFileSafe(root)) {
    for (const folder of [...folders, ...renamed]) {
      if (isFileSafe(folder) && !candidates.includes(folder))
        candidates.push(folder)
    }
  }
  if (candidates.length === 0) return
  const names = candidates
    .map((p) => path.relative(docRoot, p).split(path.sep).join("/"))
    .join("・")
  warnings.push(
    `ARCHITECTURE の正本は ${ARCHITECTURE_PATH} です。${names} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`
  )
}

function fallbackDocRoot(startDir?: string): string {
  try {
    return path.resolve(startDir ?? process.cwd())
  } catch {
    return startDir ?? "."
  }
}

// 正本にする文書の名前。metatron の config.ts が同じ規則を独立に持つ。
function resolveDocument(raw: unknown, warnings: string[]): string {
  if (raw === undefined) return ARCHITECTURE_PATH
  if (typeof raw === "string" && DOCUMENT_NAMES.includes(raw)) return raw
  warnings.push(
    `document の値(${JSON.stringify(raw)})は ${DOCUMENT_NAMES.join("・")} のどれでもないため、${ARCHITECTURE_PATH} を使います。`
  )
  return ARCHITECTURE_PATH
}

// 設定の読み込みと検証(トップレベルの型・未知の version・document・paths の型)。
// resolveDocPaths が使う。例外を投げない。
function loadPathsConfig(startDir?: string): {
  docRoot: string
  document: string
  paths: Record<string, unknown> | undefined
  warnings: string[]
} {
  const warnings: string[] = []

  let docRoot: string
  try {
    docRoot = findDocRoot(startDir)
  } catch {
    docRoot = fallbackDocRoot(startDir)
  }

  const configPath = path.join(docRoot, DOC_CONFIG_FILENAME)
  let parsed: unknown
  let parseOk = false
  try {
    // 外を指す symlink は、先の有無によらず「あるが読まない」として扱う(外のファイルの有無を出さない)。
    let isLink = false
    try {
      isLink = fs.lstatSync(configPath).isSymbolicLink()
    } catch {
      // 無ければリンクでもない
    }
    const outside = isLink && !targetInsideDocRoot(configPath, docRoot)
    if (outside || existsSafe(configPath)) {
      const text = outside ? null : readTextInside(configPath, docRoot)
      if (text === null) {
        warnings.push(
          "設定ファイルの実体が、そのフォルダの外にあるか通常のファイルでないため、読まずに既定値を使用します。"
        )
      } else {
        parsed = JSON.parse(text)
        parseOk = true
      }
    }
  } catch {
    // 「設定ファイルが無い」は警告にしないが、「あるのに読めなかった」は 1 行添える。
    warnings.push("設定を読めなかったため既定値を使用します。")
  }

  // 契約 §2: 構文エラーだけでなく、トップレベルがオブジェクトでない場合
  // (配列・null・数値・文字列)も「壊れた JSON」として全項目を既定値にする。
  let source: Record<string, unknown> | undefined
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed
    } else {
      warnings.push(
        "設定のトップレベルがオブジェクトでないため既定値を使用します。"
      )
    }
  }

  // 契約 §2: version が未知の値なら全項目を既定値として扱い、警告を 1 行添える。
  if (source !== undefined) {
    const version = source.version
    if (version !== undefined && version !== DOC_CONFIG_SUPPORTED_VERSION) {
      warnings.push(
        `設定の version(${JSON.stringify(version)})が未知のため、全項目に既定値を使用します。`
      )
      source = undefined
    }
  }

  // 未知キー($schema を含む)は無視する。エラーにしない(契約 §2)。
  const pathsRaw = source?.paths
  const paths = isPlainObject(pathsRaw) ? pathsRaw : undefined
  if (pathsRaw !== undefined && paths === undefined) {
    warnings.push(
      "paths がオブジェクトでないため、文書パスに既定値を使用します。"
    )
  }
  // metatron の injection.excludeAgentTypes は codiel では使わない。警告の有無と件数を
  // metatron と揃えるためだけに、同じ検査をする。
  const injection = source?.injection
  if (isPlainObject(injection) && injection.excludeAgentTypes !== undefined) {
    const raw = injection.excludeAgentTypes
    if (
      !Array.isArray(raw) ||
      raw.some((v) => typeof v !== "string" || v.trim() === "")
    ) {
      warnings.push(
        "injection.excludeAgentTypes が空でない文字列の配列でないため、無視します。"
      )
    }
  }
  const document = resolveDocument(source?.document, warnings)
  return { docRoot, document, paths, warnings }
}

/**
 * 契約 §2・§3: 文書パスの解決。
 *
 * 内部で findDocRoot を呼び、`metatron.config.json` の `document` と `paths` を解釈して
 * 正本の絶対パスを返す。設定が無ければ既定値。
 * 廃止した `paths.gotchas` は未知キーと同じく無視する(契約 §2)。
 * 解決結果はキャッシュしない(契約 §3 規則 4)。
 * 例外を投げない。読めない設定・壊れた設定はすべて既定値へ落とす。
 * 既定値へ落としたときは**理由を warnings で返す**(契約 §3 規則 3)。
 * 「設定ファイルが無い」は正常な状態なので警告にしない。
 */
export function resolveDocPaths(startDir?: string): DocPaths {
  const { docRoot, document, paths, warnings } = loadPathsConfig(startDir)
  const architecture = path.resolve(docRoot, document)
  // フォルダごとの文書と移動の案内は、正本が ARCHITECTURE.md のときだけ当てる。
  if (document !== ARCHITECTURE_PATH) {
    const raw = paths?.architecture
    const empty =
      raw === undefined ||
      raw === "" ||
      (Array.isArray(raw) && raw.length === 0)
    if (!empty)
      warnings.push(
        `document が ${document} のため、paths.architecture を無視します。`
      )
    return { docRoot, architecture, warnings }
  }
  // フォルダごとの文書は codiel では使わない。警告の有無と件数を metatron と揃えるためだけに解決する。
  const folders = resolveFolderArchitectures(
    docRoot,
    paths?.architecture,
    warnings
  )
  migrationWarning(
    docRoot,
    folders,
    warnings,
    renamedFolders(docRoot, paths?.architecture)
  )
  return { docRoot, architecture, warnings }
}

// ---------------------------------------------------------------------------
// ドメインマップの抽出(契約 §1・§4-2 の独立実装)
//
// 契約 §1 の**検証 4 項目**(有効な JSON / トップレベルがオブジェクトで配列でない /
// 各値が 1 要素以上の文字列配列 / キーが 1 個以上)を読み取り時にも適用する。
// JSON として parse できただけの値を「読めた」として返してはならない。metatron の
// `validateDomainsValue` が同じ判定を持っており、ここだけ緩いと同じ ARCHITECTURE に
// 対する 2 実装の答えが割れる。
//
// 終了フェンスの判定は契約 §4-2 の規則 2 と同一とし、開始行・終了行の認識も
// §4-2 の正規化(インデント許容・改行コード・末尾空白の扱い)に従う。
// **独自のフェンス判定を書かない**(契約 §1)。metatron の `src/lib/architecture.ts` が
// 同じ規則の写しを独立に持つ。ここを変えたら契約 §14 の 2 者比較テストを通す。
//
// 正規表現でブロックを切り出す実装に戻してはならない。CRLF 改行の文書を読めず
// (開始行が `\r` で終わるため一致しない)、チルダのフェンスにも対応できず、
// 「開始と同じ文字を開始と同数以上」という終了条件も表現できない。
// ---------------------------------------------------------------------------

export const DOMAINS_MARKER = "metatron:domains"

// 契約 §4-2: 行頭は半角スペース 0〜3 個のインデントを許容する(CommonMark 準拠)。
// 4 個以上のインデントはフェンスとみなさない。タブは行頭のインデントとして扱わない。
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// 契約 §4-2 規則 2: 連続の後に半角スペース・タブのみが続く場合は info string を
// 持たないものとして扱い、終了フェンスと判定する(末尾空白で閉じ損ねない)。
const FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/

// info string が `json metatron:domains` の 2 トークンであるかを判定する。
// 旧マーカー `codiel:domains` は読まない(互換読みを設けない。契約 §1)。
function isDomainsInfo(info: string): boolean {
  const tokens = info
    .trim()
    .split(/[ \t]+/)
    .filter(Boolean)
  return (
    tokens.length === 2 && tokens[0] === "json" && tokens[1] === DOMAINS_MARKER
  )
}

interface DomainsBlock {
  /** 開始行と終了フェンスの間の文字列。原文のまま。 */
  content: string
  /** 終了フェンスが見つかったか。 */
  closed: boolean
}

interface DomainsBlockLookup {
  block: DomainsBlock | null
  warnings: string[]
}

// 契約 §4-2 の状態機械でドメインマップブロックを探す。
// 同一ファイル内にブロックが 2 個以上あるときは最初のものを採り、**そのことを警告する**
// (契約 §1「警告は経路を問わず返す」。読み取り経路でも拒否はしないが黙らない)。
// 未閉フェンスは終端までを内容として扱い、警告を 1 行添える(契約 §4-3 の読み取り経路)。
// 警告の出る条件と件数は metatron の `findDomainsBlock` と揃える。例外は投げない。
function findDomainsBlocks(text: string): DomainsBlockLookup {
  // 契約 §4-2: 判定の前に各行の末尾の `\r` を除去する(CRLF 改行の文書で
  // フェンス判定が実装ごとに割れるのを防ぐ)。
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""))
  const blocks: DomainsBlock[] = []
  const warnings: string[] = []
  let fence: { char: string; count: number } | null = null
  let isTarget = false
  let openIndex = -1

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]
    if (fence) {
      const m = FENCE_CLOSE_RE.exec(t)
      // 開始と同じ文字を開始と同数以上連続させた行だけが終了フェンス。
      if (m && m[1][0] === fence.char && m[1].length >= fence.count) {
        if (isTarget)
          blocks.push({
            content: lines.slice(openIndex + 1, i).join("\n"),
            closed: true
          })
        fence = null
        isTarget = false
      }
      continue
    }
    const open = FENCE_OPEN_RE.exec(t)
    if (open) {
      fence = { char: open[1][0], count: open[1].length }
      isTarget = isDomainsInfo(open[2])
      openIndex = i
    }
  }

  // 未閉フェンスでも読み取り経路は続行する(契約 §4-3。終端までを内容として扱う)。
  if (fence && isTarget)
    blocks.push({
      content: lines.slice(openIndex + 1).join("\n"),
      closed: false
    })

  if (blocks.length > 1)
    warnings.push(
      `\`${DOMAINS_MARKER}\` ブロックが ${blocks.length} 個あります。最初のものだけを使用します。`
    )
  if (blocks.length > 0 && !blocks[0].closed)
    warnings.push(
      `\`${DOMAINS_MARKER}\` ブロックが閉じていません。ファイル終端までを内容として扱いました。`
    )
  // 契約 §1: 開始マーカーが他のフェンスに取り込まれ、ブロックとして認識されない
  // ときも警告を返す。返す値は「ブロックが無い」ときと同じ null だが、原因が違う。
  // 前者は書き手が意図して置いたブロックが読めていない状態、後者は最小 ARCHITECTURE の
  // ような正当な状態である。黙って null を返すと書き手は読まれていないことに気づけない。
  else if (fence !== null)
    warnings.push(
      `\`${DOMAINS_MARKER}\` の走査中に閉じていないコードフェンスを検出しました。マーカーがフェンス内に取り込まれていないか確認してください。`
    )

  return { block: blocks[0] ?? null, warnings }
}

/**
 * 契約 §1 の検証 4 項目のうち 2〜4(値の形)。1(有効な JSON)は呼び出し元が担う。
 * metatron の `validateDomainsValue` と**同じ判定**にする。
 * ここを緩めると、同じ ARCHITECTURE を codiel だけが「読めた」と扱う契約の割れになる。
 */
function validateDomainsValue(value: unknown): Record<string, string[]> | null {
  // 2. トップレベルがオブジェクトで、配列でない。
  if (!isPlainObject(value)) return null
  const entries = Object.entries(value)
  // 4. キーが 1 個以上ある。
  if (entries.length === 0) return null
  // 3. 各値が 1 要素以上の文字列配列である。
  for (const [, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0) return null
    if (globs.some((g) => typeof g !== "string")) return null
  }
  return value as Record<string, string[]>
}

/** domains が null になった理由。読めたときは null。 */
export type DomainsUnreadableReason =
  | "architecture_missing" // ARCHITECTURE のファイルが無い
  | "block_missing" // metatron:domains ブロックが無い
  | "invalid_json" // ブロック内が有効な JSON でない
  | "invalid_shape" // 検証 4 項目の 2〜4 に違反
  | "read_error" // 例外
  | "outside_root" // 実体が docRoot の中の通常のファイルでない(外を指す symlink など)

export interface DomainsRead {
  /** 契約 §1 の検証 4 項目をすべて満たしたドメインマップ。満たさなければ null。 */
  domains: Record<string, string[]> | null
  /**
   * 重複ブロック(契約 §1)・未閉フェンス(契約 §4-3)の警告。空配列が正常。
   * 読み取り経路は警告があっても処理を止めない。
   */
  warnings: string[]
  /** domains が null になった理由。読めたときは null。 */
  unreadable: DomainsUnreadableReason | null
}

/**
 * ARCHITECTURE のドメインマップを読み、警告と併せて返す。
 *
 * 引数は**文書ルートではなく開始ディレクトリ**である。ルートの決定を関数の内側に
 * 閉じることで、呼び出し側が基準(文書ルートか codiel 資産ルートか)を間違えようがなくなる。
 *
 * 契約 §1 の検証 4 項目を満たさない値は `domains: null`(=「読めない」)にする。
 * 例外は投げない。警告が要らない呼び出し元は `readDomains` を使う。
 */
// 読まなかった理由を、check-intent-env の警告に届ける。
function outsideWarning(architecture: string): string {
  return `${path.basename(architecture)} の実体が、metatron.config.json のあるフォルダの外にあるか通常のファイルでないため、ドメインマップを読みませんでした。`
}

export function readDomainsResult(startDir: string): DomainsRead {
  try {
    const { docRoot, architecture } = resolveDocPaths(startDir)
    // 外のまだ無いパスを指すリンクや循環するリンクも、metatron の get domains と同じく outside_root にする。
    if (!targetInsideDocRoot(architecture, docRoot))
      return {
        domains: null,
        warnings: [outsideWarning(architecture)],
        unreadable: "outside_root"
      }
    if (!fs.existsSync(architecture))
      return {
        domains: null,
        warnings: [],
        unreadable: "architecture_missing"
      }
    // 外を指す symlink の先は読まない。metatron の get domains の outside_root と揃える。
    const text = readTextInside(architecture, docRoot)
    if (text === null)
      return {
        domains: null,
        warnings: [outsideWarning(architecture)],
        unreadable: "outside_root"
      }
    const { block, warnings } = findDomainsBlocks(text)
    if (block === null)
      return { domains: null, warnings, unreadable: "block_missing" }
    // 1. ブロック内が有効な JSON である。
    let parsed: unknown
    try {
      parsed = JSON.parse(block.content)
    } catch {
      return { domains: null, warnings, unreadable: "invalid_json" }
    }
    const domains = validateDomainsValue(parsed)
    return {
      domains,
      warnings,
      unreadable: domains === null ? "invalid_shape" : null
    }
  } catch {
    return { domains: null, warnings: [], unreadable: "read_error" }
  }
}

/**
 * ARCHITECTURE のドメインマップだけを読む(警告は捨てる)。
 * 警告も要るときは `readDomainsResult` を使う。
 */
export function readDomains(startDir: string): Record<string, string[]> | null {
  return readDomainsResult(startDir).domains
}

// startDir から上方向に `.codiel` ディレクトリを持つ祖先を探す。
// 見つかればそのディレクトリを、見つからなければ startDir をそのまま返す(フォールバック)。
// cwd がプロジェクトルートのサブディレクトリの場合でも、run 探索やフェーズ制御を
// プロジェクトルート基準で行えるようにするためのもの。
// 探しているものが**文書**(ARCHITECTURE)であれば、基準が異なるため findDocRoot を使う。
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
