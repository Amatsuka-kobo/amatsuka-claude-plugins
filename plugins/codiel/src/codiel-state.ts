import fs from "node:fs"
import path from "node:path"
import {
  changedPathsSince,
  gitBranchExists,
  gitBranchHead,
  gitCommonDir,
  gitCurrentBranch,
  gitDirtyPaths,
  gitHead,
  gitMergeBase,
  gitPrefix,
  gitTreeFingerprint,
  isAncestor,
  mergesSince,
  ownCommitsSince,
  rawDiff
} from "./git.js"
import {
  findMainRoot,
  gitToplevel,
  readDomainsResult,
  resolveDocPaths
} from "./hooks/lib.js"

export type PhaseStatus =
  | "pending"
  | "in_progress"
  | "passed"
  | "awaiting_human"
export type RunStatus =
  | "active"
  | "awaiting_human"
  | "awaiting_outcome"
  | "completed"
  | "rejected"
  | "stopped"

export interface PhaseState {
  status: PhaseStatus
  attempts: number
  // SKIPPED のときだけ値を持つ
  verdict: string | null
  note: string | null
  // code 系フェーズ(workflow・test-code・implement・test-loop・fix-loop)を始めたときの HEAD。
  // 戻す前にコードを入れるフェーズを始めていたかの判定に使う
  startHead?: string
  // ゲート付きフェーズの pass-gate を通したときの HEAD。git の管理外では持たない。
  // 次のフェーズの start-phase が、ゲートの後にコミットが足されていないかを照らす
  passedHead?: string
}

// バックグラウンドで動く委譲 1 件の待ちの記録。返答は run の waits/<id>.md に書く
export interface Wait {
  id: string
  purpose: string
  phase: string
  startedAt: string
  // Agent ツールが返す委譲の ID。run を止めるときに委譲を止めるのに使う
  taskId?: string
}

export interface RunState {
  version: number
  runId: string
  // GitHub と GitLab は番号、Backlog は課題キー(PROJ-123)
  issue: number | string | null
  // intent 文書の repoRoot 相対パス
  intent: string
  // init --intent-only の run は run ブランチを作らないので null
  branch: string | null
  // チケットとコードを置くサービス。run の開始時に決め、run の間固定する。値は config.json の設定から
  // auto を除いたもので、auto は開始時の判定で github か none に決まる。
  // 1.3 までの state は integration("github" | "local")を持ち、readState がこの2つに直す
  ticket: Exclude<CodielConfig["ticket"], "auto">
  vcs: Exclude<CodielConfig["vcs"], "auto">
  // issue がどこの課題かを表す、課題のプロジェクト(null は origin と同じ)とサービスの URL。init が
  // config.json から写し、以降は config.json が変わっても変えない。1.3 までの state は持たない
  ticketProject?: string | null
  ticketHost?: string | null
  scale: "standard" | "light"
  // run の進め方。workflow は、親 intent をサブ intent に分けて Workflow で進める run。
  // 持たない state(1.1.x までの run)は standard として扱う
  mode?: RunMode
  // 画像を GitHub に載せる手段が使えるか。ticket と vcs のどちらも github でなければ両方 false
  imageUpload: { ghAttach: boolean; browser: boolean }
  // プロジェクトが metatron.config.json を持ち、metatron が構造の文書を管理しているか
  knowledgeTarget: "metatron" | "intents"
  status: RunStatus
  phase: string | null
  phases: Record<string, PhaseState>
  pr: { url: string | null }
  // 1.0.x の run が書いた修正の上限。1.1 からは書かず、読まない
  limits?: { maxFixAttempts: number }
  stopReason: string | null
  incidents: { at: string; note: string | null }[]
  createdAt: string
  updatedAt: string
  baseBranch?: string
  // run を進めている作業ツリー(`.codiel` を持つディレクトリ)の実体パス。ownRun が書く。
  // 1.5.3 までに始めて再開していない state と、サブの state は持たない
  worktreeRoot?: string
  // ドメインマップの使い方(設計書 2026-09-15 §5.1)。"mapped" は dev-plan をドメインごとに分け、
  // 担当に担当範囲を渡す。"unscoped" はドメインマップを使わないことを run 開始時に明示選択した状態。
  // init で --domain-mode を省くとキーを持たない。
  // 未記録は「モード未決」として扱い、§0 の判定をやり直す。
  domainMode?: "mapped" | "unscoped"
  // 1.4 までに set-domain が書いたドメイン名。#585 でドメインの境界を外したので、新しく書かず、読まない
  domain?: string | null
  // 並列実装のステップと、test-code・test-loop の仕様のディレクトリ(設計書 §6.6.5・§6.7・
  // §6.13.2、計画書 §6.2)。units のキーは仕様のディレクトリの ID(§6.13.3)。
  // M4 で足した任意フィールドで、version は 2 のまま据え置く。
  implement?: { steps: Record<string, StepState> }
  testCode?: { units: Record<string, StepState> }
  testLoop?: { units: Record<string, StepState> }
  // test-loop・fix-loop でテストの保護を外す間だけ真(設計書 §6.13.6)。clear-test-edit でキーごと消す
  testEdit?: boolean
  // Workflow モードの親 run が進めるサブ intent。mode が workflow の state だけが持つ
  subs?: SubEntry[]
  // sub-reset が作り直したサブの state だけが持つ。作り直した時点のサブの worktree の HEAD。
  // 作り直した最初のフェーズの start-phase が、写した前のフェーズの passedHead の代わりに
  // 照らす。作り直したブランチは前のブランチから進めた先ではないので、写した passedHead とは
  // 一致しない。from のフェーズを通したら消す
  rebaseHead?: string
  // 動いている委譲の待ち。stop-guard は 1 件以上あると止めずに通す。version は 2 のまま据え置く
  waits?: Wait[]
  // フェーズを戻した時点で、製品のコードを入れるフェーズを始めていたか。戻した後の test-code が
  // 「残った実装で通る」報告を許すのに使う。一度 true にしたら戻さない(1.3 設計書 2.4)
  implementedBeforeRewind?: boolean
  // adjust の間だけ持つ(1.3 設計書 3.2)。持つかどうかが adjust の間かの判定になる。
  // 終えたら消し、rewinds/ に移す state の控えにだけ残す
  adjust?: AdjustState
  // stop が adjust.startHead を残したもの。adjust の途中で止めた run を reopen が adjust へ戻すとき、
  // 新しい adjust.startHead に引き継ぐ。adjust-end と、adjust 以外へ戻す reopen で消す(1.3 設計書 2.5)
  adjustBaseHead?: string
  // triage の後に adjust を通すか。init が AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE から決め、以降は変えない。
  // false の run は finalize が adjust を SKIPPED で通す。割り込みの adjust はこの値に関係なく使える。
  // 持たない state は有効として扱う
  adjustEnabled?: boolean
}

// adjust の間の記録。割り込みでは、割り込む前の状態を from 以下に控える
export interface AdjustState {
  // 割り込まれたフェーズ。フェーズの間なら直前のフェーズ。triage の後のステージとしての adjust では adjust
  from: string
  // 割り込む前の run の status
  fromRunStatus: "active" | "awaiting_human"
  // 割り込む前の from のフェーズの status
  fromPhaseStatus: PhaseStatus
  // 始めた時点の HEAD
  startHead: string
  // 始めた時点の作業ツリーの状態の指紋(intent 文書と codiel の置き場を除く)
  startTree: string
  at: string
}

export type RunMode = "standard" | "workflow" | "sub"

// Workflow モードの親 run が進めるサブ intent の 1 件(進みの表の要素)。
// サブの state から読めない値だけを置く。次の工程は subs コマンドがサブの state から導く
export interface SubEntry {
  // 登録順の番号(1 始まり)
  k: number
  slug: string
  // サブ intent 文書の repoRoot 相対パス
  intent: string
  // GitHub と GitLab は番号、Backlog は課題キー(PROJ-123)
  issue: number | string | null
  scale: "standard" | "light"
  depends: string[]
  // repoRoot 相対の worktree のパス。作るまで持たない
  worktree?: string
  branch: string
  // worktree を作った時点の親ブランチの HEAD
  base?: string
  merged: boolean
  // レビューと修正の、次に始めるラウンドの番号(1 始まり)
  round: number
  // failed が続けて返った回数
  failures: number
  delegation?: unknown
  // 人に聞く問い。Workflow が戻った後に書き、人が答えたら消す
  ask?: unknown
  // 人の答えか、落ちたテストの出力のファイルのパス
  ruling?: string
  // 進みの表に反映し終えた、最後の Workflow の待ちの id
  appliedWait?: string
  // sub-drop で外したサブ。表から消さず、番号 k を使い直させない
  dropped?: true
}

export type SubStage =
  | "implement"
  | "review-fix"
  | "merge"
  | "merged"
  | "broken"
  | "dropped"

export type StepStatus =
  | "pending"
  | "running"
  | "reviewing"
  | "merged"
  | "failed"
export type GroupMode = "parallel" | "serial" | "final"

export interface StepState {
  status: StepStatus
  // 触るファイル(repoRoot 相対の glob)
  files: string[]
  // 前提ステップ。test-code と test-loop では常に空配列
  deps: string[]
  // 方式 b の最終ステップ(waves の final にだけ出る)。test-code と test-loop では常に false
  final: boolean
  // waves が記録する位置。index は groups(final なら final)の配列の添字。
  // test-code と test-loop では常に null
  group: { index: number; mode: GroupMode } | null
  // repoRoot 相対の worktree のパス
  worktree: string | null
  branch: string | null
  commits: { base: string | null; head: string | null }
  // 1.2 までの単位ごとの修正ラウンド数。1.3 でタスクレビューを廃止し、増やす遷移が無くなったので
  // 0 のまま残る。読み込む state の形を変えないために持つ
  attempts: number
  // 1.4 までに記録したドメイン名。#585 でドメインの境界を外したので、新しく書かず、読まない
  domain?: string | null
  // サブの中の単位だけが持つ。担当は報告をファイルに書かず、要約をここに残す
  summary?: string
}

export interface WaveGroup {
  steps: string[]
  mode: "parallel" | "serial"
}

// 読んだ run の state。legacy は 1.2 以前の置き場(.codiel/runs/<slug>/try-<n>/)の state で、
// 読み取りと stop・record-outcome だけを受ける(1.3 設計書 2.2)
export interface LoadedRun {
  statePath: string
  state: RunState
  legacy?: true
}
export interface ActiveRun {
  dir: string
  statePath: string
  state: RunState
}

export const STAGES: string[][] = [
  ["intent"],
  ["discuss"],
  ["workflow"],
  ["design"],
  ["test-spec", "dev-plan"],
  ["test-code"],
  ["implement"],
  ["test-loop"],
  ["intent-sync"],
  ["pr"],
  ["review"],
  ["fix-loop"],
  ["triage"],
  ["adjust"],
  ["finalize"]
]
export const PHASES: string[] = STAGES.flat()
export const GATED = new Set([
  "intent",
  "workflow",
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "intent-sync",
  "fix-loop"
])
// コードを書くフェーズ。start-phase が開始の HEAD を記録し、連続性の検査は HEAD の一致で照らす
const CODE_PHASES = new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
])
export const SKIPPABLE = new Set([
  "discuss",
  "design",
  "test-spec",
  "test-code",
  "fix-loop"
])
// SKIPPABLE のうち、軽量(scale: light)の run でだけ skip できるフェーズ
const LIGHT_ONLY_SKIPPABLE = new Set(["discuss", "design"])
// モードに合わないので init が SKIPPED で通すフェーズ。標準の run は workflow を持たず、
// Workflow モードの親 run は design から implement までをサブ intent に任せる
const MODE_SKIPPED: Record<RunMode, string[]> = {
  standard: ["workflow"],
  workflow: ["design", "test-spec", "dev-plan", "test-code", "implement"],
  // サブの state は、親 run が受け持つフェーズを持たない
  sub: [
    "intent",
    "discuss",
    "workflow",
    "intent-sync",
    "triage",
    "adjust",
    "finalize"
  ]
}
const modeOf = (st: RunState): RunMode => st.mode ?? "standard"
// init がモードに合わないために SKIPPED で通したフェーズか
const isModeSkipped = (st: RunState, name: string): boolean =>
  // 一覧に無い mode(先のバージョンが書いた state)では、どのフェーズも当てない
  (MODE_SKIPPED[modeOf(st)] ?? []).includes(name) &&
  st.phases[name]?.verdict === "SKIPPED"
const TERMINAL = new Set([
  "stopped",
  "awaiting_outcome",
  "completed",
  "rejected"
])

// slug は英小文字ケバブケースで 40 文字以内。issue-<N> の形は codiel 0.x
// (state version 1)の run ディレクトリ名と重なるので init で拒否する。
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SLUG_MAX = 40
const V1_RUN_RE = /^issue-\d+$/
// intent 文書の置き場。domains/ 配下は持続層なので含めない
const INTENT_PATH_RE = /^docs\/intents\/[^/]+\.md$/
// 1.4 で無くなったフラグ。parseArgs が値を取る形で読むと次のフラグを巻き込むので、先に拒む
const REMOVED_FLAGS = [
  "human-approved",
  "jev-approved",
  "evaluation-id",
  "verdict"
]
const BOOL_FLAGS = ["active", "intent-only", "final", "abandon-waits", "merged"]

// --sub を付けて、サブの state に対して呼べるコマンド
const SUB_COMMANDS = new Set([
  "get",
  "start-phase",
  "skip-phase",
  "complete-phase",
  "pass-gate",
  "mark-ask",
  "resume",
  "step-add",
  "step-update",
  "waves",
  "record-attempt",
  "set-test-edit",
  "clear-test-edit"
])

// --sub で、進みの表の 1 件を指すコマンド
const SUB_TABLE_COMMANDS = new Set([
  "sub-add",
  "sub-update",
  "sub-reset",
  "sub-drop"
])

// sub-reset --from に渡せるフェーズ。
// 作り直しの手順が使う 3 つに限る。HEAD が動く理由を、フェーズごとに確かめられるものだけを受ける
const SUB_RESET_FROM = ["design", "implement", "fix-loop"]

// 触るとそのステップだけの serial グループになる lockfile(計画書 §6.3)。
// ファイル名(最後のセグメント)の完全一致で判定し、置き場のディレクトリは問わない。
const LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Gemfile.lock",
  "composer.lock",
  "go.sum"
])
// parallel グループのステップ数の上限(設計書 §6.6.2 の規則 5)
const PARALLEL_MAX = 4
const STEP_STATUSES = [
  "pending",
  "running",
  "reviewing",
  "merged",
  "failed"
] as const
// 許す遷移と、その遷移で受け付ける記録のフラグ(計画書 §6.2 の表)
const STEP_TRANSITIONS: Record<string, string[]> = {
  "pending>running": ["worktree", "branch", "base"],
  "running>reviewing": [],
  "reviewing>merged": ["head"],
  "running>failed": [],
  "reviewing>failed": [],
  "failed>pending": []
}
const STEP_RECORD_FLAGS = ["worktree", "branch", "base", "head"]
// step は implement.steps、test-code は testCode.units、test-loop は testLoop.units に当たる
const STEP_KINDS = ["step", "test-code", "test-loop"] as const
type StepKind = (typeof STEP_KINDS)[number]
// 仕様のディレクトリの ID(設計書 §6.13.3)。units/ と e2e/backend/ の後は 1 つ以上、
// e2e/frontend/ と e2e/cli/ の後はちょうど 1 つのセグメントを持つ。
// 空のセグメント・`.`・`..`・`:`・`\` は isSpecDirId で別に拒否する。
const SPEC_ID_RE = /^(units\/.+|e2e\/backend\/.+|e2e\/(frontend|cli)\/[^/]+)$/
// .codiel/config.json が無いとき、またはキーが無いときの値(設計書 §6.13.4)
const DEFAULT_TESTS_DIR = "docs/codiel/tests"
const DEFAULT_RUNS_DIR = "docs/codiel/runs"
const DEFAULT_BASIC_DESIGN_DIR = "docs/design"
// .codiel/config.json の ticket(チケット管理)と vcs(バージョン管理)に書ける値。
// auto は remote からの自動判定で、キーが無いときの値でもある
const TICKET_SERVICES = ["auto", "github", "gitlab", "backlog", "none"] as const
const VCS_SERVICES = [
  "auto",
  "github",
  "gitlab",
  "backlog",
  "artifacts",
  "none"
] as const
// チケットを置くプロジェクト(ticketProject)の書き方。CLI の引数に渡すので、先頭の - を許さない
const TICKET_PROJECT_FORMS = {
  github: {
    re: /^(?:\w[\w-]*\.ghe\.com\/)?\w[\w.-]*\/[\w.][\w.-]*$/,
    form: "owner/repo(*.ghe.com は <ホスト>/owner/repo)"
  },
  gitlab: { re: /^\w[\w.-]*(?:\/[\w.][\w.-]*)+$/, form: "group/project" },
  backlog: { re: /^[A-Z][A-Z0-9_]*$/, form: "プロジェクトキー(PROJ など)" }
}
// state の ticket・vcs に書ける値(auto を除く)
const STATE_TICKETS = TICKET_SERVICES.filter((s) => s !== "auto")
const STATE_VCS = VCS_SERVICES.filter((s) => s !== "auto")
// hosts に URL を書けるサービス。GitHub のホストは remote か ticketProject から、
// Cloudflare Artifacts のホストは remote から決まる
const HOST_SERVICES = ["gitlab", "backlog"] as const

const fail = (msg: string, code = 1): never => {
  process.stderr.write(`${msg}\n`)
  process.exit(code)
}
const ok = (obj: unknown): undefined => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`)
  return undefined
}

// 全コマンドと hooks はここを通って state を読む
export function readState(p: string): RunState {
  const st = JSON.parse(fs.readFileSync(p, "utf8")) as RunState
  // workflow フェーズの導入前に作った state は、workflow を SKIPPED で通した扱いに補う
  if (st.version === 2 && st.phases && !("workflow" in st.phases))
    st.phases.workflow = {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "workflow フェーズの導入前の run"
    }
  // adjust フェーズの導入前に作った state。サブと finalize を通した run は SKIPPED で通した扱いに、
  // それ以外は pending に補う
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust =
      st.mode === "sub" || st.phases.finalize?.status === "passed"
        ? {
            status: "passed",
            attempts: 0,
            verdict: "SKIPPED",
            note: "adjust フェーズの導入前の run"
          }
        : {
            status: "pending",
            attempts: 0,
            verdict: null,
            note: null
          }
  // 1.3 までの state。version 1(0.x)の state は結末の記録だけに使うので、項目を足さない
  const old = st as Partial<RunState> & { integration?: "github" | "local" }
  if (old?.version === 2) {
    const service = old.integration === "local" ? "none" : "github"
    st.ticket = old.ticket ?? service
    st.vcs = old.vcs ?? service
    delete old.integration
  }
  return st
}
export function writeState(p: string, state: RunState): void {
  state.updatedAt = new Date().toISOString()
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
  fs.renameSync(tmp, p)
}

// run を進める作業ツリーを root にする(#824)。run を始める・進める・引き継ぐコマンドだけが呼ぶ。
// wait-clear と stop は、別の作業ツリーから run を片付けるときにも使うので呼ばない。
// resume は、再開の手順で run のブランチへ切り替える前にも使うので呼ばない
function ownRun(root: string, st: RunState): void {
  if (st.mode !== "sub") st.worktreeRoot = fs.realpathSync(root)
}

function runDir(root: string, slug: string): string {
  return path.join(root, ".codiel", "runs", slug)
}

function runStatePath(root: string, slug: string): string {
  return path.join(runDir(root, slug), "state.json")
}

// 1.2 以前の置き場(try-<n>/)を持つ slug か
function hasLegacyTries(root: string, slug: string): boolean {
  const dir = runDir(root, slug)
  if (!fs.existsSync(dir)) return false
  return fs.readdirSync(dir).some((d) => /^try-\d+$/.test(d))
}

// 1.2 以前の置き場の、state.json を持つ最新の try を読む。
// state.json の無い try(init の mkdir と writeState の間で中断したもの)は飛ばす
function legacyRun(root: string, slug: string): LoadedRun | null {
  const dir = runDir(root, slug)
  if (!fs.existsSync(dir)) return null
  const ns = fs
    .readdirSync(dir)
    .filter((d) => /^try-\d+$/.test(d))
    .map((d) => Number(d.slice(4)))
    .sort((a, b) => b - a)
  for (const n of ns) {
    const p = path.join(dir, `try-${n}`, "state.json")
    if (fs.existsSync(p))
      return { statePath: p, state: readState(p), legacy: true }
  }
  return null
}

// slug の run を読む。run の直下の state.json を先に見て、無ければ 1.2 以前の置き場を見る
export function readRun(root: string, slug: string): LoadedRun | null {
  const p = runStatePath(root, slug)
  if (fs.existsSync(p)) return { statePath: p, state: readState(p) }
  return legacyRun(root, slug)
}

// runs/ 直下のディレクトリをすべて走査し、各 run を返す。1.2 以前の置き場の run は legacy を持つ。
// 読めない state と phases の無い state の run は、run が無いものとして飛ばし、slug を標準エラー出力に出す。
// 1 つの壊れた run で、ほかの run の検索と hooks を止めないため
function allRuns(root: string, broken: string[] = []): LoadedRun[] {
  const runsRoot = path.join(root, ".codiel", "runs")
  if (!fs.existsSync(runsRoot)) return []
  const found: LoadedRun[] = []
  for (const d of fs.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    let r: LoadedRun | null = null
    let isBroken = false
    try {
      r = readRun(root, d.name)
      isBroken =
        r !== null && (typeof r.state.phases !== "object" || !r.state.phases)
    } catch {
      isBroken = true
    }
    // 1.2 の古い置き場(try-<n>/)の読めない state は、run が無いときと同じに扱う(1.3 設計書 2.2)。
    // 呼び出し元に読めない run として返すのは、直下の state.json が読めない run だけにする
    const direct = fs.existsSync(path.join(runsRoot, d.name, "state.json"))
    if (isBroken) {
      process.stderr.write(
        `codiel: 壊れた state の run を飛ばしました: ${d.name}\n`
      )
      if (direct) broken.push(d.name)
      continue
    }
    if (r) found.push(r)
  }
  return found
}

const isUnfinished = (st: RunState): boolean =>
  st.status === "active" || st.status === "awaiting_human"

// `.codiel/runs` をリンクで共有した、別の作業ツリーの run か(#824)。
// 記録された作業ツリーが今もあり、同じ記録を持つと確かめられたときだけ true を返す。
// 確かめられないとき(記録が無い・作業ツリーが消えたか移動した)は、制限が外れないよう false にする。
// `.codiel` 全体をリンクで共有するときも false にする。config.json が同じファイルになり、
// 単位の worktree の実体パスから、どちらの作業ツリーかを見分けられないためである
function isForeignRun(root: string, state: RunState): boolean {
  if (typeof state.worktreeRoot !== "string") return false
  // パスの文字列では比べない。大文字と小文字を区別しないファイルシステムで、自分の run を別物と見誤るため
  const same = (a: string, b: string): boolean => {
    const [x, y] = [a, b].map((p) => fs.statSync(p, { bigint: true }))
    return x.dev === y.dev && x.ino === y.ino
  }
  const runsOf = (dir: string): string => path.join(dir, ".codiel", "runs")
  try {
    return (
      !same(
        path.join(state.worktreeRoot, ".codiel"),
        path.join(root, ".codiel")
      ) && same(runsOf(state.worktreeRoot), runsOf(root))
    )
  } catch {
    return false
  }
}

// hooks が使う active run の検索。別の作業ツリーの run と、1.2 以前の置き場の run
// (1.3 設計書 2.2)は、run が無いときと同じにする。
// `get --active` より狭く、active と awaiting_human だけを返す。
// awaiting_outcome は outcome の自動同期のために `get --active` にだけ含める。
export function findActiveRun(root: string): ActiveRun | null {
  let best: ActiveRun | null = null
  for (const r of allRuns(root)) {
    const st = r.state
    if (r.legacy) continue
    if (!isUnfinished(st) || isForeignRun(root, st)) continue
    if (!best || st.updatedAt > best.state.updatedAt)
      best = {
        dir: path.dirname(r.statePath),
        statePath: r.statePath,
        state: st
      }
  }
  return best
}

// adjust の途中で止めた run(stopped で adjustBaseHead を持つもの)すべて。この run があるうちは、
// adjust で入れたコミットを adjust-end の検査の前に出させないため、hook が、その run の作業ツリーの
// push と PR の作成を拒み、init と別の slug の reopen も失敗する(#438)
// state を読めない run は、止めた adjust の run かを確かめられないので、安全側に倒して数える(#440)
// hook は hereOnly を渡し、別の作業ツリーの run を除く。init と reopen は、リンクで共有する run をすべて数える
export function stoppedAdjustRuns(
  root: string,
  hereOnly = false
): { runId: string }[] {
  const broken: string[] = []
  const runs = allRuns(root, broken).flatMap((r) =>
    !r.legacy &&
    r.state.status === "stopped" &&
    r.state.adjustBaseHead &&
    !(hereOnly && isForeignRun(root, r.state))
      ? [{ runId: r.state.runId }]
      : []
  )
  return [...runs, ...broken.map((runId) => ({ runId }))]
}

// 止めた adjust の run の解除の案内。hook と CLI の文言で同じものを使う
export const STOPPED_ADJUST_GUIDE =
  "自分で codiel-state reopen を呼ばずに、人へ伝えてください。解除するには、人がその run の intent のパスで /codiel:run を実行して再開し(戻り先は人が決める)、adjust-end で adjust を終えます。adjust の途中で stop すると、また同じ拒否に戻ります。その run を再開せずに捨てるときは、codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ> の後に stop で止めます(adjustBaseHead が消える)。止めた adjust の run が2つ以上あるときは、1つずつこのどちらかで片付けます。state.json を読めない run も、止めた adjust の run かを確かめられないので数えます。その run の state を人が直すか、run のディレクトリを人が片付けるまで拒みます"

// adjust の途中で止めた別の slug の run があれば失敗させる。その run があるうちは hook が
// その作業ツリーの push と PR の作成を拒むので、別の run を始めると、その run は PR を出せず、
// 止めた run も別の run が進行中のため reopen できなくなる(#438)
function stoppedAdjustProblem(
  root: string,
  slug: string,
  verb: "開始" | "再開"
): void {
  const stopped = stoppedAdjustRuns(root).filter((r) => r.runId !== slug)
  if (stopped.length > 0)
    fail(
      `adjust の途中で止めた run があります: ${stopped.map((r) => r.runId).join(", ")}。この run があるうちは、その作業ツリーの push と PR の作成が止まるので、この run を${verb}できません。${STOPPED_ADJUST_GUIDE}`
    )
}

// 1.2 以前の置き場の run を、読み取りと stop・record-outcome のほかで指したときの文言
function legacyMessage(slug: string, st: RunState): string {
  return (
    `codiel: .codiel/runs/${slug} は 1.2 以前の codiel で始めた run(status: ${st.status})であり、1.3 では続けられない。` +
    `1.2 のうちに終えるか、\`codiel-state stop --slug ${slug} --reason migrate\` で止めてから、intent のファイル名と frontmatter の run を新しい slug に付け直して \`/codiel:run\` で始める。`
  )
}

export interface CodielConfig {
  testsDir: string
  runsDir: string
  ticket: (typeof TICKET_SERVICES)[number]
  vcs: (typeof VCS_SERVICES)[number]
  // チケットを置くプロジェクト。null は、remote のリポジトリと同じプロジェクトを表す
  ticketProject: string | null
  // サービスの URL(`https://gitlab.example.com` の形)。書かれたものだけを持つ
  hosts: Partial<Record<(typeof HOST_SERVICES)[number], string>>
}

// .codiel を持つディレクトリの .codiel/config.json を読む(設計書 §6.13.4)。
// ファイルかキーが無ければ、testsDir と runsDir は既定の値、ticket と vcs は auto、
// ticketProject は null、hosts は空を返す。
// JSON として読めない・オブジェクトでない・testsDir か runsDir が文字列でない・空文字列・絶対パス・
// `..` のセグメントを含む・ticket か vcs が一覧に無い・ticketProject か hosts が不正、のいずれかは例外を投げる。
// パスは `./` と末尾の `/` を落とした repoRoot 相対の形、URL は末尾の `/` を落とした形にして返す。
// 未知のキー(1.3 までが書いた raguel など)は無視する。
export function readCodielConfig(codielRoot: string): CodielConfig {
  const dirs = readCodielDirs(codielRoot)
  const obj = readConfigObject(codielRoot)
  const ticket = configService(obj, "ticket", TICKET_SERVICES)
  return {
    ...dirs,
    ticket,
    vcs: configService(obj, "vcs", VCS_SERVICES),
    ticketProject: configTicketProject(obj, ticket),
    hosts: configHosts(obj)
  }
}

// testsDir と runsDir だけを読む。サービスの設定の誤りで、テストの保護や .gitignore の確認など、
// サービスに関わらない処理まで止めないために、ticket・vcs・ticketProject・hosts を検査しない
export function readCodielDirs(
  codielRoot: string
): Pick<CodielConfig, "testsDir" | "runsDir"> {
  const { testsDir, runsDir } = readConfigDirs(codielRoot, false)
  return { testsDir, runsDir }
}

// config.json を JSON のオブジェクトとして読む。ファイルが無ければ空のオブジェクトを返す
function readConfigObject(codielRoot: string): Record<string, unknown> {
  const file = path.join(codielRoot, ".codiel", "config.json")
  if (!fs.existsSync(file)) return {}
  let cfg: unknown
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    throw new Error(`${file} を JSON として読めません`)
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`)
  return cfg as Record<string, unknown>
}

// config.json の ticket・vcs を、書ける値の一覧と照らして返す。
// 書かれた値は、認証情報の貼り間違いでありうるので文面に出さない
function configService<T extends string>(
  cfg: Record<string, unknown>,
  key: string,
  allowed: readonly (T | "auto")[]
): T | "auto" {
  if (!(key in cfg)) return "auto"
  const hit = allowed.find((s) => s === cfg[key])
  if (hit === undefined)
    throw new Error(
      `${key} には ${allowed.join("・")} のどれかを書いてください`
    )
  return hit
}

// config.json の ticketProject を、ticket のサービスの書き方と照らして返す
function configTicketProject(
  cfg: Record<string, unknown>,
  ticket: CodielConfig["ticket"]
): string | null {
  const v = cfg.ticketProject ?? null
  if (v === null) return null
  if (ticket === "auto" || ticket === "none")
    throw new Error(
      "ticketProject は、ticket に github・gitlab・backlog のどれかを書いたときだけ書けます"
    )
  const { re, form } = TICKET_PROJECT_FORMS[ticket]
  if (
    typeof v !== "string" ||
    !re.test(v) ||
    v.split("/").some((s) => /^\.+$/.test(s))
  )
    throw new Error(
      `ticket が ${ticket} のとき、ticketProject には ${form} の形で書いてください`
    )
  return v
}

// config.json の hosts を検査する。URL は http か https のホスト(とポート)だけの形にする。
// 認証情報を git で共有させないため、ユーザー名とパスワードを含む URL は拒み、書かれたキーと値を文面に出さない。
// URL の解析は空白や `..` を黙って直すので、書かれた文字列が解析後の形と一致することまで求める
function configHosts(cfg: Record<string, unknown>): CodielConfig["hosts"] {
  if (!("hosts" in cfg)) return {}
  const raw = cfg.hosts
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("hosts は JSON のオブジェクトにしてください")
  const hosts: CodielConfig["hosts"] = {}
  for (const [key, v] of Object.entries(raw)) {
    const service = HOST_SERVICES.find((s) => s === key)
    if (service === undefined)
      throw new Error(
        `hosts のキーには ${HOST_SERVICES.join("・")} のどれかを書いてください`
      )
    const url = typeof v === "string" && URL.canParse(v) ? new URL(v) : null
    if (
      url === null ||
      !["http:", "https:"].includes(url.protocol) ||
      (v as string).toLowerCase().replace(/\/$/, "") !== url.origin
    )
      throw new Error(
        `hosts.${service} には、https://<ホスト> の形の URL を書いてください。パス・認証情報・既定のポートは付けず、日本語のドメインは xn-- の形で書きます(http も使えます)`
      )
    hosts[service] = url.origin
  }
  return hosts
}

// testsDir と runsDir を読む。withBasic のときだけ、config.json の basicDesignDir(intent-sync が設計資料を書く置き場)も
// 同じ検査をして返す。config コマンドの出力と readCodielConfig の戻り値には含めない
function readConfigDirs(
  codielRoot: string,
  withBasic: boolean
): {
  testsDir: string
  runsDir: string
  basicDesignDir: string
} {
  const obj = readConfigObject(codielRoot)
  return {
    testsDir: configDir(obj, "testsDir", DEFAULT_TESTS_DIR),
    runsDir: configDir(obj, "runsDir", DEFAULT_RUNS_DIR),
    basicDesignDir: withBasic
      ? configDir(obj, "basicDesignDir", DEFAULT_BASIC_DESIGN_DIR)
      : DEFAULT_BASIC_DESIGN_DIR
  }
}

// config.json の 1 つのキーを repoRoot 相対のディレクトリとして検査し、正規化して返す
function configDir(
  cfg: Record<string, unknown>,
  key: string,
  fallback: string
): string {
  if (!(key in cfg)) return fallback
  const v = cfg[key]
  if (typeof v !== "string") throw new Error(`${key} は文字列にしてください`)
  if (v === "") throw new Error(`${key} に空文字列は指定できません`)
  if (path.posix.isAbsolute(v) || path.win32.isAbsolute(v))
    throw new Error(`${key} には repoRoot 相対のパスを書いてください: ${v}`)
  if (v.split(/[/\\]/).includes(".."))
    throw new Error(`${key} に .. のセグメントは使えません: ${v}`)
  return normalizeRel(v)
}

// git に載せない codiel の置き場。末尾に `/` を付けると、git がシンボリックリンクに当てない
const CODIEL_IGNORED = [".codiel/runs", ".codiel/reports"]

// .gitignore に要る行(設計書 §6.15.5)。E2E の 4 行は、実行ごとのディレクトリの中を無視し、
// 直下の results.json・summary.md・failure.md だけを戻す。runsDir は共有するので行を置かない。
function gitignoreLines(testsDir: string): string[] {
  // testsDir がリポジトリ全体(`.`)のときは、`./` を付けると git が行に当たらないので接頭辞を付けない
  const base = normalizeRel(testsDir)
  const prefix = base === "." ? "" : `${base}/`
  const reports = `${prefix}e2e/**/reports/[0-9]*-*`
  return [
    ...CODIEL_IGNORED,
    `${reports}/**`,
    `!${reports}/results.json`,
    `!${reports}/summary.md`,
    `!${reports}/failure.md`
  ]
}

// .codiel を持つディレクトリの .gitignore に無い必須の行を返す。行は前後の空白を除いた
// 完全一致で比べ、`#` で始まる行と空行を数えない。ファイルが無ければ全行を返す。
// 1.5.0 までの init が書いた `/` 付きの行は、パスがシンボリックリンクでないときだけ満たすとみなす。
function missingGitignoreLines(
  codielRoot: string,
  required: string[]
): string[] {
  const file = path.join(codielRoot, ".gitignore")
  const present = new Set(
    fs.existsSync(file)
      ? fs
          .readFileSync(file, "utf8")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l !== "" && !l.startsWith("#"))
      : []
  )
  const isLink = (rel: string): boolean =>
    fs
      .lstatSync(path.join(codielRoot, rel), { throwIfNoEntry: false })
      ?.isSymbolicLink() ?? false
  return required.filter(
    (l) =>
      !present.has(l) &&
      !(CODIEL_IGNORED.includes(l) && present.has(`${l}/`) && !isLink(l))
  )
}

function parseArgs(argv: string[]): {
  pos: string[]
  flags: Record<string, string>
  bools: Set<string>
} {
  const pos: string[] = []
  const flags: Record<string, string> = {}
  const bools = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].slice(2)
    if (argv[i].startsWith("--") && REMOVED_FLAGS.includes(name))
      fail(`--${name} は 1.4 で無くなりました(Raguel ゲートの廃止)`)
    if (argv[i] === "--integration")
      fail("--integration は 1.4 で --ticket と --vcs に分かれました")
    if (!argv[i].startsWith("--")) pos.push(argv[i])
    else if (BOOL_FLAGS.includes(name)) bools.add(name)
    else {
      flags[name] = argv[i + 1]
      i++
    }
  }
  return { pos, flags, bools }
}

// glob の中括弧を展開する(設計書 §6.6.2 の重なりの判定 1)。入れ子も展開し、
// 閉じていない中括弧は展開せずに残す。
export function expandBraces(glob: string): string[] {
  const open = glob.indexOf("{")
  if (open === -1) return [glob]
  const cuts: number[] = []
  let depth = 0
  for (let i = open; i < glob.length; i++) {
    const c = glob[i]
    if (c === "{") depth++
    else if (c === "," && depth === 1) cuts.push(i)
    else if (c === "}" && --depth === 0) {
      const head = glob.slice(0, open)
      const tail = glob.slice(i + 1)
      const alts: string[] = []
      let from = open + 1
      for (const cut of [...cuts, i]) {
        alts.push(glob.slice(from, cut))
        from = cut + 1
      }
      return alts.flatMap((alt) => expandBraces(head + alt + tail))
    }
  }
  return [glob]
}

// ワイルドカードを含む最初のセグメントより前を固定部とする(判定 2)。
// 展開後に残る `{` は閉じていない中括弧なので、保守的にワイルドカードと同じに扱う。
function fixedSegments(glob: string): string[] {
  const segs = glob.split("/").filter((s) => s !== "" && s !== ".")
  const i = segs.findIndex((s) => /[*?[{]/.test(s))
  return i === -1 ? segs : segs.slice(0, i)
}

// 2 つの glob が重なりうるか(判定 3・4)。固定部をセグメント単位で先頭から比べ、
// 短いほうが長いほうの先頭に一致すれば重なりうるとみなす。固定部が空なら常に重なる。
export function globsOverlap(a: string, b: string): boolean {
  for (const x of expandBraces(a).map(fixedSegments))
    for (const y of expandBraces(b).map(fixedSegments)) {
      const n = Math.min(x.length, y.length)
      if (x.slice(0, n).every((s, i) => s === y[i])) return true
    }
  return false
}

function touchesLockfile(files: string[]): boolean {
  return files
    .flatMap(expandBraces)
    .some((f) => LOCKFILES.has(f.split("/").pop() ?? ""))
}

// implement.steps から実行の順序を決める(設計書 §6.6.2)。dev-plan の順(state のキーの順)に
// 貪欲に詰め、前提がすべて前のグループに入ったステップだけを次のグループの候補にする。
// 候補の先頭が lockfile を触るなら、そのステップだけの serial グループにする。
// それ以外は、lockfile を触らず、触るファイルが重ならない候補を 4 件まで parallel グループに入れる。
// 循環依存・未登録の前提・最終ステップを前提にする通常のステップは例外を投げる。
export function planWaves(steps: Record<string, StepState>): {
  groups: WaveGroup[]
  final: string[]
} {
  const ids = Object.keys(steps)
  for (const id of ids)
    for (const d of steps[id].deps) {
      if (!(d in steps))
        throw new Error(
          `ステップ ${id} の前提ステップ ${d} は登録されていません`
        )
      if (steps[d].final && !steps[id].final)
        throw new Error(
          `ステップ ${id} は最終ステップ ${d} を前提にできません(最終ステップは全グループの後に実行する)`
        )
    }
  const placed = new Set<string>()
  const readyOf = (rest: string[]): string[] => {
    const ready = rest.filter((id) =>
      steps[id].deps.every((d) => placed.has(d))
    )
    if (ready.length === 0)
      throw new Error(`循環依存があります: ${rest.join(", ")}`)
    return ready
  }
  const groups: WaveGroup[] = []
  let rest = ids.filter((id) => !steps[id].final)
  while (rest.length > 0) {
    const ready = readyOf(rest)
    const group: WaveGroup = touchesLockfile(steps[ready[0]].files)
      ? { steps: [ready[0]], mode: "serial" }
      : { steps: [], mode: "parallel" }
    if (group.mode === "parallel")
      for (const id of ready) {
        if (group.steps.length === PARALLEL_MAX) break
        const { files } = steps[id]
        if (touchesLockfile(files)) continue
        const clash = group.steps.some((m) =>
          steps[m].files.some((a) => files.some((b) => globsOverlap(a, b)))
        )
        if (!clash) group.steps.push(id)
      }
    for (const id of group.steps) placed.add(id)
    rest = rest.filter((id) => !placed.has(id))
    groups.push(group)
  }
  const final: string[] = []
  let finals = ids.filter((id) => steps[id].final)
  while (finals.length > 0) {
    const id = readyOf(finals)[0]
    final.push(id)
    placed.add(id)
    finals = finals.filter((f) => f !== id)
  }
  return { groups, final }
}

// 値域の決まったフラグを読む。省略も値域の外も失敗にする。
function oneOf<T extends string>(
  flags: Record<string, string>,
  name: string,
  values: readonly T[]
): T {
  const v = flags[name]
  if (v === undefined) fail(`--${name} が必要です`)
  if (!(values as readonly string[]).includes(v))
    fail(`不正な --${name}: ${v}。許される値は ${values.join(", ")} です`)
  return v as T
}

// コードを置くサービスが PR(GitLab では MR)の仕組みを持つか
function hasPullRequests(st: Pick<RunState, "vcs">): boolean {
  return st.vcs !== "none" && st.vcs !== "artifacts"
}

// --ticket と --vcs を読む。auto は、開始時の判定で決めた値に直してから渡させる
function servicesOf(
  flags: Record<string, string>
): Pick<RunState, "ticket" | "vcs"> {
  return {
    ticket: oneOf(flags, "ticket", STATE_TICKETS),
    vcs: oneOf(flags, "vcs", STATE_VCS)
  }
}

// --issue を読む。Backlog は課題キー、ほかは番号を受ける
function issueOf(
  flags: Record<string, string>,
  ticket: RunState["ticket"]
): RunState["issue"] {
  if (!("issue" in flags)) return null
  const v = flags.issue ?? ""
  if (ticket === "backlog") {
    if (!/^[A-Z][A-Z0-9_]*-[1-9]\d*$/.test(v))
      fail(
        `不正な --issue: ${v}。Backlog の課題キー(PROJ-123 の形)を渡してください`
      )
    return v
  }
  if (!/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v)))
    fail(
      `不正な --issue: ${v}。ticket が ${ticket} の run では番号を渡してください`
    )
  return Number(v)
}

// 課題の置き場を config.json から読む。init と set-integration が state に写す
function ticketTarget(
  root: string,
  ticket: RunState["ticket"]
): Pick<RunState, "ticketProject" | "ticketHost"> {
  let cfg: CodielConfig
  try {
    cfg = readCodielConfig(findMainRoot(root))
  } catch (e) {
    return fail((e as Error).message)
  }
  // auto から決まったサービスは、origin のリポジトリを使う
  const own = cfg.ticket === ticket
  return {
    ticketProject: own ? cfg.ticketProject : null,
    ticketHost:
      own && (ticket === "gitlab" || ticket === "backlog")
        ? (cfg.hosts[ticket] ?? null)
        : null
  }
}

// 記録済みの課題を、ticket を変えた後もそのまま使えるか。別のサービスの課題を指すことになるときと、
// 番号と課題キーの形が合わないときは使えない。none との行き来では、同じ課題を指し続ける
function issueFits(
  issue: RunState["issue"],
  from: RunState["ticket"],
  to: RunState["ticket"]
): boolean {
  if (issue === null || from === to || to === "none") return true
  return from === "none" && (typeof issue === "string") === (to === "backlog")
}

// --image-upload を state.imageUpload にする。GitHub を使わない run では値にかかわらず両方 false。
function imageUpload(
  flags: Record<string, string>,
  services: Pick<RunState, "ticket" | "vcs">
): RunState["imageUpload"] {
  const v = oneOf(flags, "image-upload", [
    "gh-attach",
    "browser",
    "gh-attach,browser",
    "none"
  ] as const)
  const github = services.ticket === "github" || services.vcs === "github"
  return {
    ghAttach: github && v.includes("gh-attach"),
    browser: github && v.includes("browser")
  }
}

// JSON の配列で渡すフラグを読む。glob に `{a,b}` のカンマが入るので区切り文字では受けない。
function jsonList(
  flags: Record<string, string>,
  name: string,
  required: boolean
): string[] {
  const raw = flags[name]
  if (raw === undefined) {
    if (required) fail(`--${name} が必要です`)
    return []
  }
  let v: unknown = null
  try {
    v = JSON.parse(raw)
  } catch {
    fail(`--${name} は JSON の配列で渡してください: ${raw}`)
  }
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string" && s !== ""))
    fail(`--${name} は空でない文字列の JSON 配列で渡してください: ${raw}`)
  return v as string[]
}

function stepKind(flags: Record<string, string>): StepKind {
  return "kind" in flags ? oneOf(flags, "kind", STEP_KINDS) : "step"
}

// kind の表を返す。無ければ空で作る
function stepTable(st: RunState, kind: StepKind): Record<string, StepState> {
  if (kind === "test-code") {
    st.testCode ??= { units: {} }
    return st.testCode.units
  }
  if (kind === "test-loop") {
    st.testLoop ??= { units: {} }
    return st.testLoop.units
  }
  st.implement ??= { steps: {} }
  return st.implement.steps
}

// 仕様のディレクトリの ID の形を検査する(設計書 §6.13.3)
function isSpecDirId(id: string): boolean {
  return (
    SPEC_ID_RE.test(id) &&
    !/[:\\]/.test(id) &&
    id.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  )
}

// repoRoot 相対のパスを比べられるように、`./` と末尾の `/` を落とす
function normalizeRel(p: string): string {
  return path.posix.normalize(p.replaceAll("\\", "/")).replace(/\/+$/, "")
}

function newState(
  slug: string,
  fields: Pick<
    RunState,
    | "issue"
    | "intent"
    | "branch"
    | "ticket"
    | "vcs"
    | "scale"
    | "imageUpload"
    | "knowledgeTarget"
  >,
  mode: RunMode
): RunState {
  const phases: Record<string, PhaseState> = {}
  for (const ph of PHASES)
    phases[ph] = {
      status: "pending",
      attempts: 0,
      verdict: null,
      note: null
    }
  for (const ph of MODE_SKIPPED[mode])
    Object.assign(phases[ph], {
      status: "passed",
      verdict: "SKIPPED",
      note: `mode: ${mode}`
    })
  const now = new Date().toISOString()
  return {
    version: 2,
    runId: slug,
    ...fields,
    mode,
    status: "active",
    phase: null,
    phases,
    pr: { url: null },
    stopReason: null,
    incidents: [],
    createdAt: now,
    updatedAt: now
  }
}

// workflow フェーズの開始の連続性。直前のゲートの後のコミットは、discuss の文書と intent 文書
// だけを許す。discuss の文書は直前のゲートの後に必ずコミットされ、intent 文書は discuss の中で
// 原文が書き足されうる。intent を通した後に、ほかの変更を紛れ込ませない
function workflowStartProblem(
  root: string,
  st: RunState,
  passedHead: string,
  head: string
): string | null {
  if (!isAncestor(root, passedHead, head))
    return `直前のゲートを通した HEAD(${passedHead})が、今の HEAD(${head})の祖先ではありません`
  let runsDir: string
  try {
    runsDir = readCodielDirs(findMainRoot(root)).runsDir
  } catch (e) {
    return `.codiel/config.json を読めません: ${(e as Error).message}`
  }
  const allowed = new Set([
    path.posix.join(runsDir, st.runId, "agenda.md"),
    path.posix.join(runsDir, st.runId, "discussion.md"),
    st.intent,
    ...(st.subs ?? []).map((sub) => sub.intent)
  ])
  const changed = changedPathsSince(root, passedHead)
  if (!changed)
    return `直前のゲートの後の変更を読めません(git diff ${passedHead} HEAD が失敗した)`
  const extra = changed.filter((p) => !allowed.has(p))
  return extra.length === 0
    ? null
    : `直前のゲートの後に、discuss の文書と intent 文書のほかのファイルのコミットがある(${passedHead}..${head}: ${extra.join(", ")})`
}

// 文書のフェーズ(design・test-spec・dev-plan・intent-sync)が成果物として書くパスか。
// 製品コードを含まない範囲に絞る: run の文書・テスト仕様(testsDir)・intent 文書・持続層(docs/intents/domains と design)。
// guard-write は intent〜dev-plan の書き込みを止めないので(#578)、ゲートの後のコードのコミットはここで止まる
function docPhasePaths(
  root: string,
  st: RunState
): ((p: string) => boolean) | string {
  let cfg: { runsDir: string; testsDir: string; basicDesignDir: string }
  try {
    const main = findMainRoot(root)
    cfg = readConfigDirs(main, true)
  } catch (e) {
    return `.codiel/config.json を読めません: ${(e as Error).message}`
  }
  const dirs = [cfg.runsDir, cfg.testsDir, cfg.basicDesignDir].map((d) =>
    normalizeRel(d)
  )
  const files = new Set([st.intent, ...(st.subs ?? []).map((s) => s.intent)])
  return (p) =>
    files.has(p) ||
    dirs.some((d) => d === "." || p.startsWith(`${d}/`)) ||
    /^docs\/intents\/(domains|design)\//.test(p)
}

// フェーズの間の連続性。phase より前でゲート付きフェーズを持つ最も近いステージの、
// passedHead を持つフェーズと照らす。持つフェーズが無ければ照らさない
// (skip-phase で通したフェーズは、test-code とサブのコード系フェーズのほかは passedHead を
// 持たない)。外れたら理由の文を返す。
// 直前が code 系フェーズなら、今の HEAD が passedHead と等しいことを求める。文書のフェーズなら、
// passedHead が今の HEAD の祖先で、passedHead..HEAD の変更が文書のフェーズの成果物のパス
// (docPhasePaths)だけであることを求める(ゲート通過の直後の文書のコミットを許す)
function continuityProblem(
  root: string,
  st: RunState,
  phase: string,
  head: string
): string | null {
  const stageIdx = STAGES.findIndex((s) => s.includes(phase))
  for (let i = stageIdx - 1; i >= 0; i--) {
    const gated = STAGES[i].filter((p) => GATED.has(p))
    if (gated.length === 0) continue
    // init がモードに合わないために SKIPPED で通したステージは、照らす相手にしない
    if (gated.every((p) => isModeSkipped(st, p))) continue
    const found = gated.flatMap((p) => {
      const h = st.phases[p].passedHead
      return h ? [{ phase: p, passedHead: h }] : []
    })
    // workflow の開始は、passedHead を持つ最も近いゲートまで遡って照らす
    if (found.length === 0 && phase === "workflow") continue
    if (found.length === 0) return null
    if (phase === "workflow")
      // reopen と sub-reset の後は、戻した時点の HEAD と照らす(1.3 設計書 2.4)
      return workflowStartProblem(
        root,
        st,
        st.rebaseHead ?? found[0].passedHead,
        head
      )
    const names = found.map((c) => c.phase).join("・")
    const codePhase = found.find((c) => CODE_PHASES.has(c.phase))
    if (codePhase) {
      // sub-reset の後は、写した passedHead でなく、作り直した時点の HEAD と照らす
      const passedHead = st.rebaseHead ?? found[0].passedHead
      return passedHead === head
        ? null
        : `${names} を通した後にコミットがある(${passedHead}..${head})。コミットを残すなら、run を stop してから reopen --to ${codePhase.phase} でそのフェーズをやり直してください。残さないなら、コミットを取り消してから続けてください`
    }
    // state は通した順を持たない。passedHead が最も古いコミットのフェーズを起点にする
    const base =
      found.find((c) =>
        found.every((o) => isAncestor(root, c.passedHead, o.passedHead))
      ) ?? found[0]
    const since = st.rebaseHead ?? base.passedHead
    if (!isAncestor(root, since, head))
      return `${names} を通したときの HEAD(${since})が、今の HEAD(${head})の祖先ではありません`
    const isDoc = docPhasePaths(root, st)
    if (typeof isDoc === "string") return isDoc
    const changed = changedPathsSince(root, since)
    if (!changed)
      return `${names} を通した後の変更を読めません(git diff ${since} HEAD が失敗した)`
    const extra = changed.filter((p) => !isDoc(p))
    return extra.length === 0
      ? null
      : `${names} を通した後に、文書のフェーズの成果物のほかのファイルのコミットがある(${since}..${head}: ${extra.join(", ")})。コミットを残すなら、run を stop してから reopen --to <やり直すフェーズ> でそのフェーズをやり直してください。残さないなら、コミットを取り消してから続けてください`
  }
  // workflow の開始は、照らす相手が無いまま通さない。サブ intent に任せる設計とテストの
  // ゲートを持たない run なので、通したゲートの後の変更を確かめずに進めない
  if (phase === "workflow")
    return "workflow を開始できません。HEAD を記録して通したゲートがありません(コミットの無いリポジトリで intent を通した run は、止めてから reopen --to intent で intent からやり直してください)"
  return null
}

// --slug の run を読む。1.2 以前の置き場の run は allowLegacy(get・subs・stop、awaiting_outcome への
// record-outcome、completed / rejected の run への record-outcome --outcome incident)のときだけ返し、
// ほかのコマンドでは文言を出して失敗する(1.3 設計書 2.2)。
function loadRun(
  root: string,
  flags: Record<string, string>,
  allowLegacy = false
): LoadedRun {
  const slug = flags.slug
  if (!slug) fail("--slug が必要です")
  if (!SLUG_RE.test(slug)) fail(`不正な --slug: ${slug}`)
  const loaded = readRun(root, slug) as LoadedRun
  if (!loaded) fail(`run が存在しません: ${slug}`)
  if (loaded.legacy && !allowLegacy) fail(legacyMessage(slug, loaded.state))
  return loaded
}

// サブの state を、進みの表の 1 件から作る。sub-add と sub-reset が同じ値で作る
function newSubState(parent: LoadedRun, entry: SubEntry): RunState {
  const pst = parent.state
  const st = newState(
    pst.runId,
    {
      issue: entry.issue,
      intent: entry.intent,
      branch: entry.branch,
      ticket: pst.ticket,
      vcs: pst.vcs,
      scale: entry.scale,
      imageUpload: pst.imageUpload,
      knowledgeTarget: pst.knowledgeTarget
    },
    "sub"
  )
  // サブ PR の base と、レビューの差分の範囲の起点
  st.baseBranch = `codiel/${pst.runId}`
  if (entry.scale === "light")
    Object.assign(st.phases.design, {
      status: "passed",
      verdict: "SKIPPED",
      note: "scale: light"
    })
  return st
}

// サブの state のディレクトリ。親の run のディレクトリの subs/<サブ slug>
function subDir(parent: LoadedRun, sub: string): string {
  return path.join(path.dirname(parent.statePath), "subs", sub)
}

// サブの state を読む。run の設定の項目は、読むたびに親の state の値を使う。
// 親の設定を途中で変えても、サブに同じ値を当てるためである
export function readSubState(parent: LoadedRun, sub: string): RunState {
  const st = readState(path.join(subDir(parent, sub), "state.json"))
  st.ticket = parent.state.ticket
  st.vcs = parent.state.vcs
  st.ticketProject = parent.state.ticketProject
  st.ticketHost = parent.state.ticketHost
  st.imageUpload = parent.state.imageUpload
  st.knowledgeTarget = parent.state.knowledgeTarget
  if (parent.state.domainMode) st.domainMode = parent.state.domainMode
  else delete st.domainMode
  return st
}

// --sub の対象。latest はサブの state、gitRoot はサブの worktree の絶対パス
interface SubTarget {
  parent: LoadedRun
  entry: SubEntry
  latest: LoadedRun
  gitRoot: string
}

// 進みの表から --sub のサブを引く。Workflow モードの親 run でなければ失敗する
function findSub(parent: LoadedRun, sub: string | undefined): SubEntry {
  if (!sub) return fail("--sub が必要です")
  if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
    return fail(`不正な --sub: ${sub}`)
  if (modeOf(parent.state) !== "workflow")
    return fail(
      `--sub は mode が workflow の run でだけ使えます(mode: ${modeOf(parent.state)})`
    )
  const entry = (parent.state.subs ?? []).find((e) => e.slug === sub)
  if (!entry) return fail(`サブ intent が登録されていません: ${sub}`)
  return entry
}

// サブの state の形を確かめる。全フェーズがオブジェクトであることを求める
function isSubStateShape(st: unknown): st is RunState {
  if (typeof st !== "object" || st === null || Array.isArray(st)) return false
  const phases = (st as RunState).phases
  if (typeof phases !== "object" || phases === null) return false
  return PHASES.every(
    (ph) => typeof phases[ph] === "object" && phases[ph] !== null
  )
}

// サブを作り直すか外す前の検査。人の答えを待つフェーズ(awaiting_human)があれば、答えを捨てないよう拒む。
// state が無いか読めないサブは、待ちを確かめられないので止めない(壊れた state は --from design で
// 作り直す手段であり、止めると外せないサブが残る)
function subWaitingGate(
  parent: LoadedRun,
  entry: SubEntry,
  action: string
): void {
  let st: RunState
  try {
    st = readSubState(parent, entry.slug)
  } catch {
    return
  }
  if (!isSubStateShape(st)) return
  const waiting = PHASES.filter(
    (ph) => st.phases[ph].status === "awaiting_human"
  )
  if (waiting.length > 0)
    fail(
      `サブ intent ${entry.slug} は人の答えを待つフェーズ(${waiting.join(", ")})があるため${action}。resume --slug ${parent.state.runId} --sub ${entry.slug} で待ちを解いてから呼び直してください`
    )
}

// 記録したパスが、git の作業ツリーのルートかを確かめる。
// 普通のディレクトリや symlink では、git がメインの作業ツリーを見つける。
// そのままでは、サブのゲートをメインの HEAD で照らしてしまう
function subWorktreeProblem(gitRoot: string): string | null {
  let real: string
  try {
    if (fs.lstatSync(gitRoot).isSymbolicLink())
      return `サブの worktree が symlink です: ${gitRoot}`
    real = fs.realpathSync(gitRoot)
  } catch {
    return `サブの worktree がありません: ${gitRoot}`
  }
  const top = gitToplevel(gitRoot)
  if (!top || fs.realpathSync(top) !== real)
    return `サブの worktree が git の作業ツリーではありません: ${gitRoot}。git worktree add で作り直してください`
  return null
}

function resolveSub(
  root: string,
  flags: Record<string, string>,
  cmd: string
): SubTarget {
  const parent = loadRun(root, flags, cmd === "get")
  const entry = findSub(parent, flags.sub)
  const statePath = path.join(subDir(parent, entry.slug), "state.json")
  // 読むだけの get は、親の run を止めた後と、サブをマージした後にも使う
  const readOnly = cmd === "get"
  // resume --sub は、サブの state の待ちを解くだけなので、止めた親の run にも通す。
  // 親が stopped でも解けないと、reopen --to intent --mode standard の案内が行き止まりになる
  const resuming = cmd === "resume" && parent.state.status === "stopped"
  if (!readOnly && !resuming && TERMINAL.has(parent.state.status))
    fail(
      `親の run が終端状態です(${parent.state.status})。サブ intent の state は進められません`
    )
  // resume --sub は、adjust の間も通す。sub-reset・sub-drop が拒むサブの待ちを、adjust の中で解く唯一の手段になる
  const adjusting = cmd === "resume" ? null : adjustProblem(parent.state, cmd)
  if (adjusting) fail(adjusting)
  if (!readOnly && entry.merged)
    fail(`サブ intent ${entry.slug} はマージ済みです`)
  if (!readOnly && entry.dropped)
    fail(`サブ intent ${entry.slug} は sub-drop で外しています`)
  if (!fs.existsSync(statePath))
    fail(`サブ intent ${entry.slug} は state を持ちません: ${statePath}`)
  let state: RunState
  try {
    state = readSubState(parent, entry.slug)
  } catch (e) {
    return fail(
      `サブの state を読めません: ${statePath}(${(e as Error).message})`
    )
  }
  if (!isSubStateShape(state))
    fail(`サブの state を読めません: ${statePath}(フェーズが欠けています)`)
  // resume は git を呼ばないので、worktree の記録も実体も問わない
  if (readOnly || cmd === "resume")
    return {
      parent,
      entry,
      latest: { statePath, state },
      gitRoot: root
    }
  if (!entry.worktree)
    fail(
      `サブ intent ${entry.slug} の worktree が記録されていません。sub-update --worktree で記録してください`
    )
  const gitRoot = path.join(root, entry.worktree as string)
  const problem = subWorktreeProblem(gitRoot)
  if (problem) fail(problem)
  return {
    parent,
    entry,
    latest: { statePath, state },
    gitRoot
  }
}

// サブの state から、次に行う工程を導く。読めない state は broken として返す
function subStageOf(
  parent: LoadedRun,
  entry: SubEntry
): {
  stage: SubStage
  awaiting: boolean
  prUrl: string | null
} {
  if (entry.dropped) return { stage: "dropped", awaiting: false, prUrl: null }
  let st: RunState
  try {
    st = readSubState(parent, entry.slug)
    if (!isSubStateShape(st)) throw new Error("phases")
  } catch {
    return {
      stage: entry.merged ? "merged" : "broken",
      awaiting: false,
      prUrl: null
    }
  }
  const prUrl = st.pr?.url ?? null
  if (entry.merged) return { stage: "merged", awaiting: false, prUrl }
  const awaiting = Object.values(st.phases).some(
    (ph) => ph.status === "awaiting_human"
  )
  if (st.phases.pr.status !== "passed")
    return { stage: "implement", awaiting, prUrl }
  return {
    stage: st.phases["fix-loop"].status === "passed" ? "merge" : "review-fix",
    awaiting,
    prUrl
  }
}

// 次に sub-reset を呼んだときの番号。archive/*.json の数の次。
// 前の sub-reset が archive を書いた後、サブの state を書く前に止まっていたら、同じ番号を使い直す。
// 止まった状態では、最後の archive が今のサブの state(無ければ空の state)と同じ内容である
function nextResetOf(parent: LoadedRun, sub: string): number {
  const dir = path.join(subDir(parent, sub), "archive")
  if (!fs.existsSync(dir)) return 1
  const m = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).length + 1
  if (m === 1) return m
  const last = path.join(dir, `${m - 1}.json`)
  const cur = path.join(subDir(parent, sub), "state.json")
  try {
    const now = fs.existsSync(cur) ? fs.readFileSync(cur, "utf8") : "{}\n"
    return fs.readFileSync(last, "utf8") === now ? m - 1 : m
  } catch {
    return m
  }
}

// コミットの ID(SHA-1 か SHA-256)
const COMMIT_ID_RE = /^([0-9a-f]{40}|[0-9a-f]{64})$/

// 待ちの報告のファイル。run のディレクトリの waits/<id>.md
function waitReport(latest: LoadedRun, id: string): string {
  return path.join(path.dirname(latest.statePath), "waits", `${id}.md`)
}

// step-update の遷移の前に、単位の報告のファイルを確かめる。
// 置き場は run のディレクトリの steps/<単位の名前>/<ファイル> に限る。
// unit は、worktree を記録した要素の単位の名前(worktree の名前)。記録が無ければ null で、名前は見ない。
function requireStepFile(
  root: string,
  latest: LoadedRun,
  value: string | undefined,
  spec: {
    flag: string
    file: string
    pattern: RegExp
    what: string
    unit: string | null
  }
): undefined {
  const steps = path.join(path.dirname(latest.statePath), "steps")
  const place = `${path.relative(root, steps)}/${spec.unit ?? "<単位の名前>"}/${spec.file}`
  const hint = `${spec.what}を ${place} に書いてから、--${spec.flag} <そのパス> を付けて呼んでください`
  if (!value) return fail(`--${spec.flag} が必要です。${hint}`)
  const abs = path.resolve(root, value)
  const parts = path.relative(steps, abs).split(path.sep)
  if (
    !abs.startsWith(steps + path.sep) ||
    parts.length !== 2 ||
    (spec.unit !== null && parts[0] !== spec.unit) ||
    !spec.pattern.test(parts[1] ?? "")
  )
    fail(`--${spec.flag} の置き場が違います: ${value}。${hint}`)
  let body = ""
  try {
    body = fs.readFileSync(abs, "utf8")
  } catch {
    fail(`--${spec.flag} のファイルがありません: ${value}。${hint}`)
  }
  if (body.trim() === "")
    fail(`--${spec.flag} のファイルが空です: ${value}。${hint}`)
  return undefined
}

// 製品のコードを入れるフェーズ。戻す時点でどれかを始めていたら implementedBeforeRewind を立てる
const CODE_WRITING_PHASES = ["workflow", "implement", "test-loop", "fix-loop"]
// 戻すフェーズの単位の記録(steps/ の下のディレクトリの名前の接頭辞)
const STEP_DIR_PREFIXES: Record<string, string[]> = {
  design: ["design-review"],
  implement: ["step-", "merge-", "implement-review"],
  "test-spec": ["test-spec-"],
  "test-code": ["test-code-"],
  "test-loop": ["test-loop-"]
}
// コミットしていない変更の検査で数えない置き場。codiel が使う置き場と、会話記録の置き場(#755)。
// 会話記録は run の成果物でなく、adjust の会話のたびに書かれる
const UNCOUNTED_DIRS = [
  ".codiel/runs/",
  ".codiel/reports/",
  ".codiel/worktrees/",
  "docs/chat/"
]

// adjust の間に使えるコマンド(1.3 設計書 3.2)。adjust-start も入れない。ほかは、状態を問わず通すもののほか、
// adjust の間にサブを作り直す・外すコマンドと、adjust を終えるコマンドに限る
const ADJUST_ALLOWED = new Set([
  "get",
  "subs",
  "sub-reset",
  "sub-drop",
  "sub-update",
  "stop",
  "adjust-end",
  "wait-clear",
  "claim",
  "set-integration",
  // clear-test-edit は、テストの保護を外したまま残さないための解除で、wait-clear と同じく状態を問わず通す
  "clear-test-edit"
])

// adjust の間に使えないコマンドを呼んだときの失敗の文言。使えるなら null
function adjustProblem(st: RunState, cmd: string): string | null {
  return st.adjust && !ADJUST_ALLOWED.has(cmd)
    ? `adjust の間は ${cmd} を使えません。codiel-state adjust-end --slug ${st.runId} --to <フェーズ|continue> で adjust を終えてから呼んでください`
    : null
}

// run の intent 文書(Workflow モードではサブ intent の文書を含む)。adjust で書き足してよい文書で、
// 作業ツリーの指紋にも数えない
function intentDocsOf(st: RunState): Set<string> {
  return new Set([st.intent, ...(st.subs ?? []).map((e) => e.intent)])
}

// 作業ツリーの指紋の対象外にするパス。intent 文書と、UNCOUNTED_DIRS の置き場
// intent 文書のパスは git のルートからの相対、UNCOUNTED_DIRS は .codiel を持つディレクトリからの相対である
function adjustSkips(
  st: RunState
): (relTop: string, relDir: string | null) => boolean {
  const docs = intentDocsOf(st)
  return (relTop, relDir) =>
    docs.has(relTop) ||
    (relDir !== null && UNCOUNTED_DIRS.some((d) => relDir.startsWith(d)))
}

// adjust に入る(1.3 設計書 3.2)。triage が passed で adjust が pending なら、ステージとしての adjust に入る。
// それ以外は割り込みとして、フェーズの status を変えずに入る。startHead は reopen が引き継ぐ起点を渡す
function beginAdjust(root: string, st: RunState, startHead?: string): void {
  const stage =
    st.phases.triage?.status === "passed" &&
    st.phases.adjust?.status === "pending"
  const from = stage ? "adjust" : (st.phase ?? "intent")
  const head = gitHead(root)
  if (!head)
    fail("adjust の起点の HEAD を読めません(git rev-parse HEAD が失敗した)")
  const tree = gitTreeFingerprint(root, adjustSkips(st))
  if (tree === null) fail("作業ツリーの状態を読めません(git status が失敗した)")
  st.adjust = {
    from,
    fromRunStatus: st.status === "awaiting_human" ? "awaiting_human" : "active",
    fromPhaseStatus: st.phases[from]?.status ?? "pending",
    startHead: startHead ?? (head as string),
    startTree: tree as string,
    at: new Date().toISOString()
  }
  if (stage) {
    st.phases.adjust.status = "in_progress"
    st.phase = "adjust"
  }
  st.status = "awaiting_human"
}

// adjust-end --to continue の検査(1.3 設計書 3.2)。外れたら理由の文を返す
function adjustContinueProblem(
  root: string,
  st: RunState,
  adjust: AdjustState
): string | null {
  const head = gitHead(root)
  if (!head) return "HEAD を読めません(git rev-parse HEAD が失敗した)"
  if (!isAncestor(root, adjust.startHead, head))
    return `起点の HEAD(${adjust.startHead})が、今の HEAD(${head})の祖先ではありません`
  const changed = changedPathsSince(root, adjust.startHead)
  if (!changed)
    return `起点の後の変更を読めません(git diff ${adjust.startHead} HEAD が失敗した)`
  const docs = intentDocsOf(st)
  const extra = changed.filter((p) => !docs.has(p))
  if (extra.length > 0)
    return `起点の後に、intent 文書のほかのファイルのコミットがあります(${adjust.startHead}..${head}: ${extra.join(", ")})`
  if (st.branch !== null) {
    const current = gitCurrentBranch(root)
    if (current !== st.branch)
      return `今のブランチ(${current ?? "なし"})が run のブランチ(${st.branch})と違います`
  }
  if (gitTreeFingerprint(root, adjustSkips(st)) !== adjust.startTree)
    return "作業ツリーが、起点から intent 文書のほかも変わっています"
  return null
}

// サブの state を外す。state を archive/dropped.json に移し、進みの表に印を付ける。
// 進みの表から消さないので、外したサブの slug と番号 k を使い直させない
function dropSubState(parent: LoadedRun, entry: SubEntry): void {
  const dir = subDir(parent, entry.slug)
  const cur = path.join(dir, "state.json")
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true })
  if (fs.existsSync(cur))
    fs.renameSync(cur, path.join(dir, "archive", "dropped.json"))
  entry.dropped = true
}

// adjust の起点の後に、run の文書・intent 文書・testsDir の外のファイルが変わったか。
// 読めないときは、変わったものとして数える
function adjustChangedProduct(
  root: string,
  st: RunState,
  startHead: string
): boolean {
  const changed = changedPathsSince(root, startHead)
  if (!changed) return true
  let dirs: string[] = []
  try {
    const cfg = readCodielDirs(root)
    dirs = [cfg.runsDir, cfg.testsDir]
  } catch {
    dirs = []
  }
  const docs = intentDocsOf(st)
  return changed.some(
    (p) =>
      !docs.has(p) &&
      !INTENT_PATH_RE.test(p) &&
      !dirs.some((d) => d === "." || p === d || p.startsWith(`${d}/`))
  )
}

// フェーズを戻す処理(1.3 設計書 2.4)。CLI に出さず、reopen の中でだけ行う。
// 検査に外れたら失敗し、何も書き換えない。allowOffBranch は今のブランチを照らさないとき、
// ignorePaths はコミットしていない変更の検査で数えないパス。adjustStartHead は、adjust の起点の HEAD
function rewindRun(
  root: string,
  run: LoadedRun,
  to: string,
  opts: {
    allowOffBranch: boolean
    ignorePaths: string[]
    adjustStartHead?: string
  }
): void {
  const st = run.state
  if (!PHASES.includes(to)) fail(`不正な --to: ${to}`)
  if (to === "finalize") fail("--to に finalize は渡せません")
  if ((MODE_SKIPPED[modeOf(st)] ?? []).includes(to))
    fail(`--to ${to} は mode: ${modeOf(st)} の run が持たないフェーズです`)
  const firstOpen = PHASES.find((ph) => st.phases[ph]?.status !== "passed")
  if (firstOpen && PHASES.indexOf(to) > PHASES.indexOf(firstOpen))
    fail(
      `--to には、最初の passed でないフェーズ(${firstOpen})か、それより前のフェーズを渡してください: ${to}`
    )
  const waits = st.waits ?? []
  if (waits.length > 0)
    fail(
      `待ちが残っています: ${waits.map((w) => w.id).join(", ")}。委譲を止めるか完了を待って片付けてから呼んでください`
    )
  if (st.branch !== null && !opts.allowOffBranch) {
    const current = gitCurrentBranch(root)
    if (current !== st.branch)
      fail(
        `今のブランチ(${current ?? "なし"})が run のブランチ(${st.branch})と違います。git switch ${st.branch} してから呼んでください`
      )
  }
  const dirty = gitDirtyPaths(root)
  const prefix = gitPrefix(root)
  if (dirty === null || prefix === null)
    fail("コミットしていない変更を読めません(git status が失敗した)")
  const extra = (dirty ?? []).filter(
    (p) =>
      !UNCOUNTED_DIRS.some((d) => p.startsWith(`${prefix}${d}`)) &&
      !opts.ignorePaths.includes(p)
  )
  if (extra.length > 0)
    fail(
      `コミットしていない変更があります: ${extra.join(", ")}。コミットするか片付けてから呼んでください`
    )
  const stageIdx = STAGES.findIndex((s) => s.includes(to))
  const rewound = STAGES.slice(stageIdx)
    .flat()
    .filter((ph) => !isModeSkipped(st, ph))
  const kept = PHASES.filter((ph) => !rewound.includes(ph))
  // 戻すフェーズの単位の worktree は、オーケストレーターが先に片付ける
  const tables: [string, Record<string, StepState> | undefined][] = [
    ["implement", st.implement?.steps],
    ["test-code", st.testCode?.units],
    ["test-loop", st.testLoop?.units]
  ]
  const leftovers = tables.flatMap(([ph, table]) =>
    rewound.includes(ph)
      ? Object.values(table ?? {}).flatMap((e) =>
          e.worktree && fs.existsSync(path.join(root, e.worktree))
            ? [e.worktree]
            : []
        )
      : []
  )
  if (leftovers.length > 0)
    fail(
      `戻すフェーズの単位の worktree が残っています: ${leftovers.join(", ")}。worktree とブランチを消してから呼んでください`
    )
  const head = gitHead(root)
  // 戻さないゲートの passedHead が今の HEAD の祖先でなければ、ゲートを通したコミットが消えている
  for (const ph of kept) {
    const h = st.phases[ph]?.passedHead
    if (h && (!head || !isAncestor(root, h, head)))
      fail(
        `戻さない ${ph} のゲートを通した HEAD(${h})が、今の HEAD(${head ?? "なし"})の祖先ではありません。--to ${ph} か、それより前のフェーズから戻してください`
      )
  }
  // 戻す前の state と、待ちの報告と、戻すフェーズの単位の記録を rewinds/<m>/ に移す
  // 移す途中で失敗したら、state を書き換えずに止める。呼び直すと、次の番号の rewinds/ に残りを移す
  try {
    const dir = path.dirname(run.statePath)
    const rewindsDir = path.join(dir, "rewinds")
    const m =
      (fs.existsSync(rewindsDir)
        ? fs.readdirSync(rewindsDir).filter((d) => /^\d+$/.test(d)).length
        : 0) + 1
    const dest = path.join(rewindsDir, String(m))
    fs.mkdirSync(dest, { recursive: true })
    fs.copyFileSync(run.statePath, path.join(dest, "state.json"))
    const waitsDir = path.join(dir, "waits")
    if (fs.existsSync(waitsDir))
      fs.renameSync(waitsDir, path.join(dest, "waits"))
    const stepsDir = path.join(dir, "steps")
    if (fs.existsSync(stepsDir)) {
      const prefixes = rewound.flatMap((ph) => STEP_DIR_PREFIXES[ph] ?? [])
      for (const name of fs.readdirSync(stepsDir)) {
        const move =
          prefixes.some((p) => name.startsWith(p)) ||
          (name === "intent-sync" && rewound.includes("intent-sync"))
        if (!move) continue
        fs.mkdirSync(path.join(dest, "steps"), { recursive: true })
        fs.renameSync(path.join(stepsDir, name), path.join(dest, "steps", name))
      }
    }
  } catch (e) {
    fail(
      `フェーズを戻す前の記録を rewinds/ に移せません: ${(e as Error).message}。${path.dirname(run.statePath)} の rewinds/ を確かめてから呼び直してください`
    )
  }
  if (
    CODE_WRITING_PHASES.some((ph) => st.phases[ph]?.startHead) ||
    (opts.adjustStartHead &&
      adjustChangedProduct(root, st, opts.adjustStartHead))
  )
    st.implementedBeforeRewind = true
  for (const ph of rewound)
    st.phases[ph] = {
      status: "pending",
      attempts: 0,
      verdict: null,
      note: null
    }
  if (rewound.includes("implement")) delete st.implement
  if (rewound.includes("test-code")) delete st.testCode
  if (rewound.includes("test-loop")) delete st.testLoop
  delete st.testEdit
  delete st.domain
  // 連続性の検査は、戻した時点の HEAD と照らす。ブランチに残ったコミットはゲートを通らない(D2)
  if (head) st.rebaseHead = head
  else delete st.rebaseHead
  st.status = "active"
  st.phase = to
  st.stopReason = null
}

export function main(argv: string[], root: string = process.cwd()): undefined {
  const { pos, flags, bools } = parseArgs(argv)
  const cmd = pos[0]
  // --sub を付けたコマンドは、サブの state を読み書きし、git はサブの worktree で呼ぶ
  if ("sub" in flags && !SUB_COMMANDS.has(cmd) && !SUB_TABLE_COMMANDS.has(cmd))
    fail(`${cmd ?? "(コマンドなし)"} は --sub を受けません`)
  const subTarget =
    "sub" in flags && SUB_COMMANDS.has(cmd)
      ? resolveSub(root, flags, cmd)
      : null
  const gitRoot = subTarget ? subTarget.gitRoot : root
  const load = (allowLegacy = false): LoadedRun => {
    const r = subTarget ? subTarget.latest : loadRun(root, flags, allowLegacy)
    // adjust の間は、使えるコマンドのほかを拒む(1.3 設計書 3.2)。サブの state は親の adjust を持たず、
    // --sub を付けたコマンドは resolveSub が親の state で拒む
    const problem = adjustProblem(r.state, cmd)
    if (problem) fail(problem)
    return r
  }

  if (cmd === "init") {
    const slug = flags.slug
    if (!slug) fail("--slug が必要です")
    if (!SLUG_RE.test(slug) || slug.length > SLUG_MAX)
      fail(
        `不正な --slug: ${slug}。英小文字と数字をハイフンでつないだ ${SLUG_MAX} 文字以内にしてください`
      )
    if (V1_RUN_RE.test(slug))
      fail(
        `--slug に issue-<N> の形は使えません(codiel 0.x の run ディレクトリと重なるため): ${slug}`
      )
    const rawIntent = flags.intent
    if (!rawIntent) fail("--intent が必要です")
    if (path.isAbsolute(rawIntent))
      fail(`--intent には repoRoot 相対のパスを渡してください: ${rawIntent}`)
    // `./` などを落としてから記録する。置き場は docs/intents/ 直下の *.md に限る(設計書 §6.3.1)。
    // guard-write がフェーズを問わず通すのは、docs/intents/ の下だけである。
    const intent = path.posix.normalize(rawIntent.replaceAll("\\", "/"))
    if (!INTENT_PATH_RE.test(intent))
      fail(
        `--intent には docs/intents/ 直下の .md を repoRoot 相対で渡してください: ${rawIntent}`
      )
    const services = servicesOf(flags)
    const issue = issueOf(flags, services.ticket)
    const scale = oneOf(flags, "scale", ["standard", "light"] as const)
    const knowledgeTarget = oneOf(flags, "knowledge-target", [
      "metatron",
      "intents"
    ] as const)
    const upload = imageUpload(flags, services)
    const domainMode =
      "domain-mode" in flags
        ? oneOf(flags, "domain-mode", ["mapped", "unscoped"] as const)
        : undefined
    const mode: RunMode =
      "mode" in flags
        ? oneOf(flags, "mode", ["standard", "workflow"] as const)
        : "standard"
    // Workflow モードの親 run は discuss を必ず行うので、軽量にできない
    if (mode === "workflow" && scale === "light")
      fail("--mode workflow の run は --scale standard で作ってください")
    if (hasLegacyTries(root, slug))
      fail(
        `slug ${slug} は 1.2 以前の codiel で始めた run(.codiel/runs/${slug}/try-<n>/)です。1.3 では続けられません。` +
          "intent のファイル名と frontmatter の run を新しい slug に付け直してから init してください"
      )
    // 1 つの run は state を 1 つだけ持つ。止まった run は reopen で再開する
    if (fs.existsSync(runStatePath(root, slug)))
      fail(
        `slug ${slug} の run は既にあります。止まった run は codiel-state reopen --slug ${slug} で再開し、新しく始めるなら別の slug を選んでください`
      )
    // hooks は active run を 1 つだけ選ぶので、別の slug に未完了の run が残ると、その run のガードが外れる。
    // awaiting_outcome は数えない。hook のフェーズのガードは掛からず、別の run の進行を妨げないため
    const others = allRuns(root).filter(
      (r) =>
        !r.legacy &&
        r.state.runId !== slug &&
        (r.state.status === "active" || r.state.status === "awaiting_human")
    )
    if (others.length > 0)
      fail(
        `別の slug に未完了の run があります: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}。` +
          "同時に進められる run は 1 つだけです。再開しない run を finalize か codiel-state stop --slug <slug> --reason <理由> で終端にしてから init し直してください(orchestrating-runs の §1)"
      )
    stoppedAdjustProblem(root, slug, "開始")
    // run の無い slug の run ブランチは、利用者が作ったか、別の slug の worktree ブランチと名前が
    // 重なったものなので、この run のものとして使わない
    if (gitBranchExists(root, `codiel/${slug}`))
      fail(
        `ブランチ codiel/${slug} が既にありますが、slug ${slug} の run はありません。ブランチを消すか、別の slug を選んでください`
      )
    const dir = runDir(root, slug)
    fs.mkdirSync(path.join(dir, "reports"), { recursive: true })
    const state = newState(
      slug,
      {
        issue,
        intent,
        branch: bools.has("intent-only") ? null : `codiel/${slug}`,
        ...services,
        scale,
        imageUpload: upload,
        knowledgeTarget
      },
      mode
    )
    if (flags["base-branch"]) state.baseBranch = flags["base-branch"]
    Object.assign(state, ticketTarget(root, services.ticket))
    if (domainMode) state.domainMode = domainMode
    state.adjustEnabled = ["1", "true", "on"].includes(
      process.env.AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE?.trim().toLowerCase() ??
        ""
    )
    const p = runStatePath(root, slug)
    ownRun(root, state)
    writeState(p, state)
    return ok({ statePath: p, state })
  }

  // Workflow モードの親 run にサブ intent を登録し、サブの state を作る。
  // discuss の後、workflow フェーズを始める前に、依存先から順に呼ぶ
  if (cmd === "sub-add") {
    const parent = loadRun(root, flags)
    const pst = parent.state
    const adjusting = adjustProblem(pst, cmd)
    if (adjusting) fail(adjusting)
    if (modeOf(pst) !== "workflow")
      fail(
        `sub-add は mode が workflow の run でだけ使えます(mode: ${modeOf(pst)})`
      )
    if (TERMINAL.has(pst.status)) fail(`すでに終端状態です: ${pst.status}`)
    if (pst.phases.workflow.status !== "pending")
      fail(
        `sub-add は workflow フェーズを始める前にだけ使えます(workflow: ${pst.phases.workflow.status})`
      )
    const sub = flags.sub
    if (!sub) fail("--sub が必要です")
    if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
      fail(
        `不正な --sub: ${sub}。英小文字と数字をハイフンでつないだ ${SLUG_MAX} 文字以内にしてください`
      )
    // 1.2 の前の try のマージ済みのサブを登録し直す --merged は、1.3 で消した(1.3 設計書 2.7)
    if (bools.has("merged"))
      fail(
        "sub-add の --merged は 1.3 で無くなりました。進みの表は run の state に残り続けるので、登録し直さずに使ってください"
      )
    const subs = pst.subs ?? []
    const same = subs.find((e) => e.slug === sub)
    if (same?.dropped)
      fail(
        `サブ intent ${sub} は sub-drop で外しています。外した slug は使い直せないので、別の slug で登録してください`
      )
    if (same) fail(`サブ intent は登録済みです: ${sub}`)
    const rawIntent = flags.intent
    if (!rawIntent) fail("--intent が必要です")
    const intent = path.posix.normalize(rawIntent.replaceAll("\\", "/"))
    if (!INTENT_PATH_RE.test(intent))
      fail(
        `--intent には docs/intents/ 直下の .md を repoRoot 相対で渡してください: ${rawIntent}`
      )
    // 外したサブの intent は、別の slug で登録し直せる
    if (
      intent === pst.intent ||
      subs.some((e) => !e.dropped && e.intent === intent)
    )
      fail(
        `--intent が、親の intent か登録済みのサブ intent と同じです: ${intent}`
      )
    const issue = issueOf(flags, pst.ticket)
    const scale = oneOf(flags, "scale", ["standard", "light"] as const)
    const depends = (flags.depends ?? "")
      .split(",")
      .map((d) => d.trim())
      .filter((d) => d !== "")
    // 依存先は登録済みで外していないサブに限る。依存先から順に登録させるので、循環は作れない
    for (const d of depends)
      if (!subs.some((e) => e.slug === d && !e.dropped))
        fail(
          `--depends のサブ intent が登録されていません: ${d}。依存先から順に sub-add してください`
        )
    // 番号は使った番号の最大の次にする。外したサブの番号は使い直さない
    const k = Math.max(0, ...subs.map((e) => e.k)) + 1
    const entry: SubEntry = {
      k,
      slug: sub,
      intent,
      issue,
      scale,
      depends,
      branch: `codiel/${pst.runId}--${sub}`,
      merged: false,
      round: 1,
      failures: 0
    }
    const st = newSubState(parent, entry)
    const dir = subDir(parent, sub)
    fs.mkdirSync(path.join(dir, "reports"), { recursive: true })
    const subStatePath = path.join(dir, "state.json")
    writeState(subStatePath, st)
    pst.subs = [...subs, entry]
    writeState(parent.statePath, pst)
    return ok({ statePath: parent.statePath, subStatePath, sub: entry })
  }

  // 進みの表の 1 件を書き換える。渡したフラグは 1 回の書き込みでまとめて反映する
  if (cmd === "sub-update") {
    const parent = loadRun(root, flags)
    const entry = findSub(parent, flags.sub)
    if (TERMINAL.has(parent.state.status))
      fail(`すでに終端状態です: ${parent.state.status}`)
    if (entry.dropped)
      fail(`サブ intent ${entry.slug} は sub-drop で外しています`)
    // マージ済みにできるのは、レビューと修正を終えたサブだけ
    if (bools.has("merged") && !entry.merged) {
      let fixLoop: string | undefined
      try {
        fixLoop = readSubState(parent, entry.slug).phases?.["fix-loop"]?.status
      } catch {
        fixLoop = undefined
      }
      if (fixLoop !== "passed")
        fail(
          `--merged は、fix-loop が passed のサブ intent にだけ付けられます(fix-loop: ${fixLoop ?? "state を読めません"})`
        )
      entry.merged = true
    }
    if ("worktree" in flags) {
      const wt = normalizeRel(flags.worktree ?? "")
      if (wt !== `.codiel/worktrees/${parent.state.runId}/${entry.slug}`)
        fail(
          `--worktree は .codiel/worktrees/${parent.state.runId}/${entry.slug} にしてください: ${flags.worktree}`
        )
      entry.worktree = wt
    }
    if ("branch" in flags) {
      const prefix = `codiel/${parent.state.runId}--${entry.slug}`
      if (!new RegExp(`^${prefix}(\\.r[1-9]\\d*)?$`).test(flags.branch ?? ""))
        fail(
          `--branch は ${prefix} か、その末尾に .r<番号> を付けた名前にしてください: ${flags.branch}`
        )
      entry.branch = flags.branch
    }
    if ("base" in flags) {
      // git の引数に渡す値なので、コミットの ID の形だけを受ける
      if (!COMMIT_ID_RE.test(flags.base ?? ""))
        fail(
          `--base にはコミットの ID(40 桁か 64 桁の 16 進数)を渡してください: ${flags.base}`
        )
      entry.base = flags.base
    }
    for (const name of ["round", "failures"] as const)
      if (name in flags) {
        const min = name === "round" ? 1 : 0
        if (
          !/^\d+$/.test(flags[name] ?? "") ||
          !Number.isSafeInteger(Number(flags[name])) ||
          Number(flags[name]) < min
        )
          fail(`不正な --${name}: ${flags[name]}`)
        entry[name] = Number(flags[name])
      }
    // 空の文字列は項目を消す。値の付け忘れ(undefined)は、消さずに失敗させる
    for (const name of ["delegation", "ask"] as const)
      if (name in flags) {
        if (flags[name] === undefined) fail(`--${name} に値が必要です`)
        if (flags[name] === "") {
          delete entry[name]
          continue
        }
        let value: unknown
        try {
          value = JSON.parse(flags[name])
        } catch {
          fail(`--${name} が JSON ではありません: ${flags[name]}`)
        }
        if (typeof value !== "object" || value === null || Array.isArray(value))
          fail(
            `--${name} には JSON のオブジェクトを渡してください: ${flags[name]}`
          )
        entry[name] = value
      }
    if ("ruling" in flags) {
      if (flags.ruling === undefined) fail("--ruling に値が必要です")
      if (flags.ruling) entry.ruling = flags.ruling
      else delete entry.ruling
    }
    if ("applied-wait" in flags) {
      if (!flags["applied-wait"]) fail("--applied-wait が空です")
      entry.appliedWait = flags["applied-wait"]
    }
    writeState(parent.statePath, parent.state)
    return ok({ statePath: parent.statePath, sub: entry })
  }

  // サブの state を、from のフェーズから作り直す。git は操作しない。ブランチと worktree の
  // 作り直しは、呼ぶ前にオーケストレーターが済ませる。前の state は archive/<m>.json に残す
  if (cmd === "sub-reset") {
    const parent = loadRun(root, flags)
    const entry = findSub(parent, flags.sub)
    const pst = parent.state
    if (TERMINAL.has(pst.status))
      fail(
        `親の run が終端状態です(${pst.status})。サブ intent の state は作り直せません`
      )
    if (entry.merged) fail(`サブ intent ${entry.slug} はマージ済みです`)
    if (entry.dropped)
      fail(`サブ intent ${entry.slug} は sub-drop で外しています`)
    subWaitingGate(parent, entry, "作り直せません")
    const from = flags.from
    if (!from || !SUB_RESET_FROM.includes(from))
      fail(
        `--from にはサブが進めるフェーズを渡してください(${SUB_RESET_FROM.join("・")}): ${from}`
      )
    let m = 0
    try {
      m = nextResetOf(parent, entry.slug)
    } catch (e) {
      fail(`サブの archive を読めません: ${(e as Error).message}`)
    }
    if (!entry.worktree)
      fail(
        `サブ intent ${entry.slug} の worktree が記録されていません。sub-update --worktree で記録してください`
      )
    const wt = path.join(root, entry.worktree as string)
    const problem = subWorktreeProblem(wt)
    if (problem) fail(problem)
    // 別のリポジトリ(クローン)を worktree のパスに置くと、親ブランチを差し替えられる
    const common = gitCommonDir(root)
    if (!common || gitCommonDir(wt) !== common)
      fail(
        `サブの worktree が、メインの作業ツリーと同じリポジトリの worktree ではありません: ${wt}。git worktree add で作り直してください`
      )
    const head = gitHead(wt) as string
    if (!head)
      fail(
        `サブの worktree の HEAD を読めません(git rev-parse HEAD が失敗した): ${wt}`
      )
    const current = gitCurrentBranch(wt)
    if (current !== entry.branch)
      fail(
        `サブの worktree のブランチ(${current ?? "なし"})が、進みの表の branch(${entry.branch})と違います。sub-update --branch で記録してから呼んでください`
      )
    const dir = subDir(parent, entry.slug)
    const subStatePath = path.join(dir, "state.json")
    // 壊れた state は写すものが無いので、最初のフェーズからでないと作り直せない
    let old: RunState | null = null
    try {
      const st = readSubState(parent, entry.slug)
      if (isSubStateShape(st)) old = st
    } catch {
      old = null
    }
    if (!old && from !== "design")
      fail(
        `サブの state を読めません: ${subStatePath}。壊れた state は --from design でだけ作り直せます`
      )
    // rebaseHead は、次の start-phase の連続性の検査で、写したフェーズの passedHead の代わりに使う。
    // ゲートの後のコミットを隠さないよう、HEAD が手順どおりの位置にあることを先に確かめる
    // 親ブランチは、メインの作業ツリーで完全な名前(refs/heads/…)からコミットに解く。
    // 短い名前のままだと、同じ名前のタグやほかの ref が先に当たる
    const parentBranch = `codiel/${pst.runId}`
    const parentHead = gitBranchHead(root, parentBranch) as string
    if (!parentHead) fail(`親ブランチ ${parentBranch} を読めません`)
    // 進みの表の base は sub-update で書き換えられる値なので、そのまま信用しない。
    // 親ブランチの上のコミットであることを確かめる
    if (from !== "fix-loop") {
      if (!entry.base || !COMMIT_ID_RE.test(entry.base))
        fail(
          `進みの表の base がコミットの ID ではありません: ${entry.base ?? "なし"}`
        )
      if (!isAncestor(wt, entry.base as string, parentHead))
        fail(
          `進みの表の base(${entry.base})が、親ブランチ ${parentBranch} の上のコミットではありません。親ブランチの HEAD からブランチを作り直してください`
        )
    }
    if (from === "design") {
      // 親ブランチの HEAD から作り直したばかりのブランチで、コミットを持たない
      if (!entry.base || head !== entry.base)
        fail(
          `--from design は、親ブランチの HEAD から作り直したブランチでだけ使えます(worktree の HEAD: ${head}、進みの表の base: ${entry.base ?? "なし"})`
        )
    } else if (from === "implement") {
      // 新しいブランチに、前の回の test-code までのコミットを積み直してある
      const testCode = old?.phases["test-code"]
      if (testCode?.status !== "passed" || !testCode.passedHead)
        fail(
          "--from implement は、test-code を通したサブでだけ使えます。--from design で作り直してください"
        )
      const oldHead = testCode?.passedHead as string
      if (!entry.base || !isAncestor(wt, entry.base, head))
        fail(
          `進みの表の base(${entry.base ?? "なし"})が、worktree の HEAD(${head})の祖先ではありません`
        )
      const base = entry.base as string
      const oldBase = gitMergeBase(wt, oldHead, base)
      // 変えたファイル・モード・変更の前後の内容が、前の回の test-code までの変更と同じであること。
      // 親ブランチが同じファイルを変えていると変更の前の内容が変わるので、design からやり直す
      const before = oldBase ? rawDiff(wt, oldBase, oldHead) : null
      const after = rawDiff(wt, base, head)
      if (before === null || after === null)
        fail(
          `前の回の test-code までの変更(${oldHead})と、積み直した変更を比べられません。--from design で作り直してください`
        )
      if (before !== after)
        fail(
          `積み直した変更(${base}..${head})が、前の回の test-code までの変更と違います。test-code までのコミットだけを cherry-pick してください。親ブランチが同じファイルを変えているときは、--from design で作り直してください`
        )
    } else {
      // fix-loop からのやり直しは、ブランチを作り直さない。前の回のゲートの後に積んでよいのは、
      // 親ブランチの取り込み(マージコミット)だけである
      if (old?.phases.review?.status !== "passed")
        fail(
          "--from fix-loop は、review を終えたサブでだけ使えます。--from implement か --from design で作り直してください"
        )
      // 続けて作り直すときは、前の作り直しで確かめた位置(rebaseHead)を起点にする
      const gate =
        old?.phases["fix-loop"]?.passedHead ??
        old?.rebaseHead ??
        old?.phases["test-loop"]?.passedHead
      if (!gate)
        fail("--from fix-loop は、test-loop を通したサブでだけ使えます")
      const gateHead = gate as string
      if (!isAncestor(wt, gateHead, head))
        fail(
          `前の回のゲートの HEAD(${gateHead})が、worktree の HEAD(${head})の祖先ではありません`
        )
      const own = ownCommitsSince(wt, gateHead, parentHead)
      if (!own)
        fail(
          `前の回のゲートの後のコミットを読めません(git rev-list ${gateHead}..HEAD --not ${parentBranch} が失敗した)`
        )
      // 親ブランチの取り込みは、起点の後に進んだ親ブランチのコミットを親に持つ
      const merges = mergesSince(wt, gateHead, parentHead)
      if (!merges) fail("前の回のゲートの後のマージコミットを読めません")
      const fake = (merges ?? []).filter(
        (mc) =>
          !mc.parents.some(
            (p) => isAncestor(wt, p, parentHead) && !isAncestor(wt, p, gateHead)
          )
      )
      if (fake.length > 0)
        fail(
          `前の回のゲートの後に、親ブランチの取り込みでないマージコミットがあります(${fake.map((mc) => mc.commit).join(", ")})。ゲートを通していない変更を fix-loop の起点に含められません`
        )
      if ((own ?? []).length > 0)
        fail(
          `前の回のゲートの後に、親ブランチの取り込みのほかのコミットがあります(${(own ?? []).join(", ")})。ゲートを通していない変更を fix-loop の起点に含められません`
        )
    }
    // sub-add と同じ値で作る。モードに合わないフェーズと軽量の design は、ここで SKIPPED になる
    const st = newSubState(parent, entry)
    st.rebaseHead = head
    const fromIdx = PHASES.indexOf(from)
    const copied = new Set<string>()
    for (const ph of PHASES.slice(0, fromIdx)) {
      const prev = old?.phases[ph]
      if (st.phases[ph].status === "passed" || prev?.status !== "passed")
        continue
      st.phases[ph] = structuredClone(prev)
      copied.add(ph)
    }
    // 写したフェーズの記録だけを残す。作り直すフェーズの記録、domain、テストの編集の許可は消える
    if (old) {
      if (copied.has("implement") && old.implement) st.implement = old.implement
      if (copied.has("test-code") && old.testCode) st.testCode = old.testCode
      if (copied.has("test-loop") && old.testLoop) st.testLoop = old.testLoop
      if (copied.has("pr")) st.pr = old.pr
    }
    st.phase = PHASES.findLast((ph) => copied.has(ph)) ?? null
    const archive = path.join(dir, "archive")
    try {
      fs.mkdirSync(archive, { recursive: true })
      if (fs.existsSync(subStatePath))
        fs.copyFileSync(subStatePath, path.join(archive, `${m}.json`))
      else fs.writeFileSync(path.join(archive, `${m}.json`), "{}\n")
      // implement と design からのやり直しでは、前の回の報告を残さない
      if (from === "implement" || from === "design")
        for (const name of ["reports", "steps"]) {
          if (!fs.existsSync(path.join(dir, name))) continue
          // 呼び直しでは、前の呼び出しが移し終えている
          if (fs.existsSync(path.join(archive, String(m), name))) continue
          fs.mkdirSync(path.join(archive, String(m)), { recursive: true })
          fs.renameSync(
            path.join(dir, name),
            path.join(archive, String(m), name)
          )
        }
      fs.mkdirSync(path.join(dir, "reports"), { recursive: true })
      writeState(subStatePath, st)
    } catch (e) {
      fail(
        `サブの state を作り直せません: ${(e as Error).message}。同じ --from で呼び直してください`
      )
    }
    return ok({
      statePath: parent.statePath,
      subStatePath,
      archive: path.join(archive, `${m}.json`),
      sub: entry
    })
  }

  // 未マージのサブを外す(1.3 設計書 2.4)。worktree とブランチの片付けはオーケストレーターが行う
  if (cmd === "sub-drop") {
    const parent = loadRun(root, flags)
    const entry = findSub(parent, flags.sub)
    const pst = parent.state
    if (TERMINAL.has(pst.status)) fail(`すでに終端状態です: ${pst.status}`)
    if (entry.merged)
      fail(`サブ intent ${entry.slug} はマージ済みなので外せません`)
    if (entry.dropped) fail(`サブ intent ${entry.slug} は外し済みです`)
    const workflow = pst.phases.workflow.status
    if (!pst.adjust && workflow !== "pending" && workflow !== "in_progress")
      fail(
        `sub-drop は adjust の間か、workflow が pending か in_progress のときだけ使えます(workflow: ${workflow})`
      )
    const dependents = (pst.subs ?? []).filter(
      (e) => !e.dropped && e.depends.includes(entry.slug)
    )
    if (dependents.length > 0)
      fail(
        `サブ intent ${entry.slug} に依存するサブがあります: ${dependents.map((e) => e.slug).join(", ")}。依存するサブを先に外すか、依存を直してください`
      )
    subWaitingGate(parent, entry, "外せません")
    try {
      dropSubState(parent, entry)
    } catch (e) {
      fail(`サブの state を移せません: ${(e as Error).message}`)
    }
    writeState(parent.statePath, pst)
    return ok({ statePath: parent.statePath, sub: entry })
  }

  // 止まった run を、同じ state のままフェーズを戻して再開する(1.3 設計書 2.5)
  if (cmd === "reopen") {
    const latest = loadRun(root, flags)
    const st = latest.state
    const slug = flags.slug
    let to: string | undefined = flags.to
    let intentOnly = false
    const baseHead = st.adjustBaseHead
    const fromOutcome = st.status === "awaiting_outcome"
    if (st.status === "stopped") {
      // adjust の途中で止めた run は、adjustBaseHead..HEAD の変更に合わせて戻り先を人に確かめる
      if (baseHead && !to)
        fail(
          `adjust の途中で止めた run の reopen には --to が必要です。adjustBaseHead(${baseHead})..HEAD の変更に、adjust で変えたものを最も早く作ったフェーズを戻り先として、人に確かめてください`
        )
      if (!to) {
        const open = PHASES.find((ph) => st.phases[ph].status !== "passed")
        // finalize と、全フェーズを通した run は、adjust に戻す
        to = open === undefined || open === "finalize" ? "adjust" : open
      }
    } else if (fromOutcome) {
      // PR が OPEN かは、オーケストレーターが reopen の前に確かめる
      if (to !== "adjust")
        fail(
          "PR の結末を待つ run は --to adjust でだけ再開できます。直す内容を adjust で人と決めてください"
        )
    } else if (st.status === "completed" && st.branch === null) {
      // intent だけを残した run は、同じ intent から本来の run を始める
      if (to !== undefined && to !== "intent")
        fail(`intent だけの run は --to intent でだけ再開できます: ${to}`)
      if (gitBranchExists(root, `codiel/${slug}`))
        fail(
          `ブランチ codiel/${slug} が既にあります。ブランチを消すか、別の slug を選んでください`
        )
      to = "intent"
      intentOnly = true
    } else if (st.status === "completed" || st.status === "rejected")
      fail(
        `${st.status} の run は再開できません。新しい slug の intent で始めてください`
      )
    else
      fail(
        st.adjust
          ? `adjust の間の run は reopen できません。adjust-end で adjust を終えるか、stop で止めてください`
          : `止まっていない run は reopen できません(status: ${st.status})。resume か stop を使ってください`
      )
    const target = to as string
    if (("scale" in flags || "mode" in flags) && target !== "intent")
      fail("--scale と --mode は --to intent のときだけ渡せます")
    const scale =
      "scale" in flags
        ? oneOf(flags, "scale", ["standard", "light"] as const)
        : st.scale
    const mode: RunMode =
      "mode" in flags
        ? oneOf(flags, "mode", ["standard", "workflow"] as const)
        : modeOf(st)
    if (mode === "workflow" && scale !== "standard")
      fail("--mode workflow の run は scale を standard にしてください")
    // hooks は active run を 1 つだけ選ぶ(init と同じ検査)
    const others = allRuns(root).filter(
      (r) =>
        !r.legacy &&
        r.state.runId !== slug &&
        (r.state.status === "active" || r.state.status === "awaiting_human")
    )
    if (others.length > 0)
      fail(
        `別の slug に未完了の run があります: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}。終端にしてから reopen してください`
      )
    // 止めた adjust の run 自身の reopen は解除の手段なので止めない。止めた adjust の run が
    // 2つ以上あっても、どれか1つから再開できる
    if (!(st.status === "stopped" && baseHead))
      stoppedAdjustProblem(root, slug, "再開")
    // 標準の run へ切り替えるときは、未マージのサブをすべて外す
    const toDrop =
      modeOf(st) === "workflow" && mode === "standard"
        ? (st.subs ?? []).filter((e) => !e.merged && !e.dropped)
        : []
    for (const sub of toDrop) subWaitingGate(latest, sub, "外せません")
    // intent を通す前に止めた run(commit-failed など)は、ブランチの作成と intent のコミットを
    // capturing-intent がやり直すので、ブランチと intent 文書を照らさない
    const beforeIntent =
      target === "intent" && st.phases.intent.status !== "passed"
    // adjust へ戻すときは、git の読み取りを rewindRun の前に確かめる。ファイルの移動だけを残さないため
    if (target === "adjust") {
      if (!gitHead(root))
        fail("adjust の起点の HEAD を読めません(git rev-parse HEAD が失敗した)")
      if (gitTreeFingerprint(root, adjustSkips(st)) === null)
        fail("作業ツリーの状態を読めません(git status が失敗した)")
    }
    rewindRun(root, latest, target, {
      allowOffBranch: st.branch === null || beforeIntent,
      ignorePaths: beforeIntent ? [st.intent] : [],
      adjustStartHead: baseHead
    })
    ownRun(root, st)
    if (target === "adjust") {
      // 止めて再開するだけで、adjust で入れたコミットが continue の検査を経ずに finalize で push されないよう、
      // 止める前の起点を引き継ぐ。PR 待ちから戻すときは、今の HEAD が起点になる
      beginAdjust(root, st, baseHead)
      if (fromOutcome) st.adjustBaseHead = st.adjust?.startHead
    } else delete st.adjustBaseHead
    if (intentOnly) st.branch = `codiel/${slug}`
    st.scale = scale
    const oldMode = modeOf(st)
    if (mode !== oldMode) {
      for (const ph of MODE_SKIPPED[oldMode])
        st.phases[ph] = {
          status: "pending",
          attempts: 0,
          verdict: null,
          note: null
        }
      for (const ph of MODE_SKIPPED[mode])
        st.phases[ph] = {
          status: "passed",
          attempts: 0,
          verdict: "SKIPPED",
          note: `mode: ${mode}`
        }
      // 標準の run へ切り替えるときは、未マージのサブをすべて外す。マージ済みのサブは記録に残す
      try {
        for (const sub of toDrop) dropSubState(latest, sub)
      } catch (e) {
        // 移し終えたサブの印も残すため、state を書いてから止める
        writeState(latest.statePath, st)
        fail(
          `サブの state を移せません: ${(e as Error).message}。外し終えていないサブを sub-drop で外してください`
        )
      }
      st.mode = mode
    }
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // adjust に入る(1.3 設計書 3.2)。run の規則に縛られずに人と会話し、直す場である。
  // 出入りはこのコマンドと adjust-end に限る
  if (cmd === "adjust-start") {
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    if (st.branch === null)
      fail("branch が null の run(init --intent-only)では adjust に入れません")
    const waits = st.waits ?? []
    if (waits.length > 0)
      fail(
        `待ちが残っています: ${waits.map((w) => w.id).join(", ")}。完了を待つか、委譲を止めて待ちを片付けてから呼んでください`
      )
    beginAdjust(root, st)
    ownRun(root, st)
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // adjust を終える(1.3 設計書 3.2)。--to continue は割り込みの前の状態か finalize へ、フェーズ名は
  // そのフェーズから戻す。戻す処理は reopen と同じ rewindRun で、adjust-end の中でだけ呼ぶ
  if (cmd === "adjust-end") {
    const to = flags.to
    if (!to) fail("--to が必要です(戻り先のフェーズか continue)")
    const latest = load()
    const st = latest.state
    const adjust = st.adjust
    if (!adjust) fail(`adjust の間ではありません(status: ${st.status})`)
    const a = adjust as AdjustState
    if (to === "continue") {
      const problem = adjustContinueProblem(root, st, a)
      if (problem)
        fail(
          `${problem}。adjust で変えたものを最も早く作ったフェーズを戻り先として人に確かめ、--to に渡してください`
        )
      if (a.from === "adjust") {
        st.phases.adjust.status = "passed"
        st.status = "active"
        st.phase = "finalize"
      } else st.status = a.fromRunStatus
    } else {
      if (to === "adjust")
        fail(
          "adjust-end は --to adjust を受けません。adjust を続けるなら adjust-end を呼ばずに会話を続けてください"
        )
      rewindRun(root, latest, to, {
        allowOffBranch: false,
        ignorePaths: [],
        adjustStartHead: a.startHead
      })
    }
    delete st.adjust
    delete st.adjustBaseHead
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // 進みの表と、サブの state から導いた次の工程を返す
  if (cmd === "subs") {
    if ("try" in flags)
      fail(
        "subs の --try は 1.3 で無くなりました。run は state を 1 つだけ持つので、--slug だけで読んでください"
      )
    const parent = loadRun(root, flags, true)
    const entries = parent.state.subs ?? []
    const stages = new Map(
      entries.map((e) => [e.slug, subStageOf(parent, e)] as const)
    )
    const subs = entries.map((e) => {
      const { stage, awaiting, prUrl } = stages.get(e.slug) as {
        stage: SubStage
        awaiting: boolean
        prUrl: string | null
      }
      const needsHuman = e.ask !== undefined || awaiting
      const depsMerged = (e.depends ?? []).every(
        (d) => stages.get(d)?.stage === "merged"
      )
      return {
        ...e,
        stage,
        // サブ PR の URL。サブの state の pr フェーズが持つ値
        prUrl,
        needsHuman,
        ready:
          depsMerged &&
          !needsHuman &&
          stage !== "merged" &&
          stage !== "broken" &&
          stage !== "dropped",
        nextReset: e.merged || e.dropped ? null : nextResetOf(parent, e.slug)
      }
    })
    return ok({ statePath: parent.statePath, mode: modeOf(parent.state), subs })
  }

  if (cmd === "get") {
    if (bools.has("active")) {
      const runs: { statePath: string; state: RunState }[] = []
      // 1.2 以前の置き場の run。§0 が、続けられない run の片付けを案内する(1.3 設計書 2.2)
      const legacyRuns: {
        slug: string
        statePath: string
        status: RunStatus
      }[] = []
      const unreadableRuns: string[] = []
      const all = allRuns(root, unreadableRuns)
      for (const r of all) {
        const { statePath, state } = r
        if (r.legacy)
          legacyRuns.push({
            slug: path.basename(path.dirname(path.dirname(statePath))),
            statePath,
            status: state.status
          })
        if (["completed", "rejected", "stopped"].includes(state.status))
          continue
        // 古い置き場の awaiting_outcome は、結末の同期で終端にできるので、今と同じ形で返す
        if (!r.legacy || state.status === "awaiting_outcome")
          runs.push({ statePath, state })
      }
      // adjust の途中で止めた run と、state を読めない run。§0 が、聞き取りの前に解除の案内を示す(#440)
      const stoppedAdjust = all.flatMap((r) =>
        !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead
          ? [
              {
                slug: r.state.runId,
                intent: r.state.intent,
                branch: r.state.branch,
                phase: r.state.phase
              }
            ]
          : []
      )
      return ok({
        runs,
        legacyRuns,
        stoppedAdjustRuns: stoppedAdjust,
        unreadableRuns
      })
    }
    const latest = load(true)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "stop") {
    const latest = load(true)
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const waits = latest.state.waits ?? []
    if (waits.length > 0 && !bools.has("abandon-waits"))
      fail(
        `待ちが残っています: ${waits.map((w) => w.id).join(", ")}。委譲を止めるか完了を待って片付けてください。止められず待てないときだけ、人に確かめてから --abandon-waits を付けます`
      )
    if (bools.has("abandon-waits")) delete latest.state.waits
    // adjust の起点は残し、reopen が adjust へ戻すときに引き継ぐ
    if (latest.state.adjust) {
      latest.state.adjustBaseHead = latest.state.adjust.startHead
      delete latest.state.adjust
    }
    latest.state.status = "stopped"
    latest.state.stopReason = flags.reason ?? null
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "start-phase") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    if (phase === "adjust")
      fail(
        `adjust は start-phase で始められません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます。state の adjustEnabled が false の run では、adjust に入らず finalize へ進みます`
      )
    const latest = load()
    const st = latest.state
    if (st.status !== "active")
      fail(`run が active ではありません(${st.status})。resume してください`)
    // run ブランチを持たないまま実装系のフェーズへ進ませない
    if (st.branch === null && phase !== "intent")
      fail(
        `branch が null の run(init --intent-only)では intent 以外のフェーズを開始できません: ${phase}`
      )
    const stageIdx = STAGES.findIndex((s) => s.includes(phase))
    for (let i = 0; i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`前フェーズが未完了です: ${prev}(${st.phases[prev].status})`)
    if (!["pending", "in_progress"].includes(st.phases[phase].status))
      fail(
        `フェーズ ${phase} は ${st.phases[phase].status} のため開始できません`
      )
    // Workflow モードの親 run は design から implement までをサブ intent に任せる。サブ intent が
    // 無いまま workflow を通すと、それらのゲートをどこも通らない run になる
    if (phase === "workflow" && !st.subs?.some((e) => !e.dropped))
      fail(
        "workflow を開始できません。外していないサブ intent が 1 件も登録されていません"
      )
    // code 系フェーズは開始の HEAD を記録する。in_progress のフェーズを
    // 開始し直しても書き換えない。起点を後ろへずらせないため
    if (CODE_PHASES.has(phase) && !st.phases[phase].startHead) {
      const head = gitHead(gitRoot)
      if (!head)
        fail(
          `フェーズ ${phase} の開始の HEAD を読めません(git rev-parse HEAD が失敗した): ${gitRoot}`
        )
      const problem = continuityProblem(gitRoot, st, phase, head as string)
      if (problem) fail(problem)
      st.phases[phase].startHead = head as string
    }
    st.phases[phase].status = "in_progress"
    st.phase = phase
    // 前のフェーズで消し忘れた保護の解除を持ち越さない
    delete st.testEdit
    ownRun(root, st)
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  if (cmd === "skip-phase") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    if (phase === "adjust")
      fail(
        `adjust は skip-phase で飛ばせません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます。state の adjustEnabled が false の run では、adjust に入らず finalize へ進みます`
      )
    if (!SKIPPABLE.has(phase))
      fail(
        `${phase} はスキップできません(skip-phase は discuss・design・test-spec・test-code・fix-loop のみ対応)`
      )
    if (!flags.reason) fail("--reason が必要です")
    const latest = load()
    const st = latest.state
    if (st.status !== "active")
      fail(`run が active ではありません(${st.status})。resume してください`)
    // start-phase と同じく、run ブランチを持たない run を intent より先へ進ませない
    if (st.branch === null)
      fail(
        `branch が null の run(init --intent-only)では ${phase} をスキップできません`
      )
    if (LIGHT_ONLY_SKIPPABLE.has(phase) && st.scale !== "light")
      fail(
        `${phase} をスキップできるのは scale が light の run だけです(scale: ${st.scale})`
      )
    const ph = st.phases[phase]
    if (ph.status !== "pending")
      fail(
        `フェーズ ${phase} は ${ph.status} のためスキップできません(skip-phase は start-phase の前にだけ使える。${phase === "fix-loop" ? "開始済みのループは pass-gate で通過する" : "開始済みなら、成果物を作ってから pass-gate で通過する"})`
      )
    const stageIdx = STAGES.findIndex((s) => s.includes(phase))
    for (let i = 0; i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`前フェーズが未完了です: ${prev}(${st.phases[prev].status})`)
    // サブでは、前のゲートの後に積んだコミットを、確かめないまま飛ばさせない。test-code は
    // メインの run でも同じにする。passedHead が無いと implement の開始が何も照らさない
    if (phase === "test-code" || (flags.sub && CODE_PHASES.has(phase))) {
      const head = gitHead(gitRoot)
      if (!head)
        fail(`HEAD を読めません(git rev-parse HEAD が失敗した): ${gitRoot}`)
      const problem = continuityProblem(gitRoot, st, phase, head as string)
      if (problem) fail(problem)
      // 次の start-phase の連続性の検査と sub-reset が、ここを起点にする
      ph.passedHead = head as string
      // test-code の skip は pass-gate の代わりに HEAD を記録するので、rebaseHead は使い終わる。
      // 残すと、implement の開始が古い rebaseHead と照らす
      if (phase === "test-code") delete st.rebaseHead
    }
    ph.status = "passed"
    ph.verdict = "SKIPPED"
    ph.note = flags.reason
    st.phase = phase
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  if (cmd === "pass-gate") {
    const phase = pos[1]
    if (!GATED.has(phase))
      fail(`${phase} はゲート対象フェーズではありません(complete-phase を使用)`)
    const latest = load()
    // workflow のゲートは、全サブ intent を親ブランチへマージした後に通す
    if (phase === "workflow") {
      const open = (latest.state.subs ?? []).filter(
        (e) => !e.merged && !e.dropped
      )
      if (open.length > 0)
        fail(
          `マージしていないサブ intent があります: ${open.map((e) => e.slug).join(", ")}`
        )
      // サブをすべて外すと、design から implement までのゲートをどこも通らない run になる
      if (!(latest.state.subs ?? []).some((e) => e.merged && !e.dropped))
        fail(
          "workflow を通せません。マージした(外していない)サブ intent が 1 件もありません"
        )
    }
    const ph = latest.state.phases[phase]
    if (ph.status !== "in_progress")
      fail(`フェーズ ${phase} は in_progress ではありません(${ph.status})`)
    ph.status = "passed"
    // 1.3 の run が残した ASK・STOP の判定は、通したフェーズに持ち越さない
    ph.verdict = null
    const passedHead = gitHead(gitRoot)
    if (passedHead) ph.passedHead = passedHead
    // sub-reset とフェーズを戻した後の最初のゲートを通したので、rebaseHead は使い終わる。
    // 消すのはここと test-code の skip-phase だけにする。ゲートの無いフェーズの完了で消すと、次の start-phase が
    // 古い passedHead と照らす(1.3 設計書 2.4)
    delete latest.state.rebaseHead
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "complete-phase") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    if (phase === "adjust")
      fail(
        `adjust は complete-phase で完了できません。codiel-state adjust-end --slug ${flags.slug ?? "<slug>"} --to continue で終えてください`
      )
    if (GATED.has(phase))
      fail(`${phase} はゲート対象フェーズです(pass-gate を使用)`)
    const latest = load()
    const ph = latest.state.phases[phase]
    if (ph.status !== "in_progress")
      fail(`フェーズ ${phase} は in_progress ではありません(${ph.status})`)
    // PR の仕組みが無い run(vcs が none か artifacts)は、pr.url を null のまま残す
    if (phase === "pr" && hasPullRequests(latest.state)) {
      if (!flags["pr-url"])
        fail(
          `vcs が ${latest.state.vcs} の run の pr フェーズには --pr-url が必要です`
        )
      latest.state.pr.url = flags["pr-url"]
    }
    ph.status = "passed"
    ph.note = flags.note ?? null
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "mark-ask") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const ph = latest.state.phases[phase]
    // passed(skip 済みを含む)を巻き戻すと、ゲートの記録が消え、後続のフェーズを開始できなくなる。
    // pending を in_progress にできるのは start-phase だけで、mark-ask → resume で迂回させない。
    // 例外は start-phase を持たない finalize で、pending のまま確認してよい(設計書 §6.1.1)。
    if (ph.status === "passed")
      fail(`フェーズ ${phase} は passed のため mark-ask できません`)
    if (ph.status === "pending" && phase !== "finalize")
      fail(
        `フェーズ ${phase} は pending のため mark-ask できません。start-phase してから確認してください`
      )
    ph.status = "awaiting_human"
    latest.state.status = "awaiting_human"
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "resume") {
    const latest = load()
    if (latest.state.status !== "awaiting_human")
      fail(`awaiting_human ではありません(${latest.state.status})`)
    latest.state.status = "active"
    for (const ph of Object.values(latest.state.phases))
      if (ph.status === "awaiting_human") ph.status = "in_progress"
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // 進行中の run を、呼んだ作業ツリーで引き継ぐ。別の worktree で再開すると、
  // 次の start-phase まで hook の制限が当たらないので、run のブランチへ切り替えた後に呼ぶ(#824)
  if (cmd === "claim") {
    const latest = load()
    if (!isUnfinished(latest.state))
      fail(
        `進行中の run ではありません(${latest.state.status})。止まった run は codiel-state reopen で再開してください`
      )
    ownRun(root, latest.state)
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // 待ちの id は報告のファイル名に使うので、パスに使えない文字を拒む
  if (cmd === "wait-add") {
    const id = flags.id
    if (!id) fail("--id が必要です")
    if (!SLUG_RE.test(id) || id.length > 100)
      fail(
        `不正な --id: ${id}。英小文字と数字をハイフンでつなぎ、100 文字以内にしてください`
      )
    const purpose = (flags.purpose ?? "").trim()
    if (purpose === "") fail("--purpose が必要です")
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    if ((st.waits ?? []).some((w) => w.id === id))
      fail(`待ち ${id} はすでに残っています`)
    if (fs.existsSync(waitReport(latest, id)))
      fail(
        `${waitReport(latest, id)} がすでにあります(id は run の中で使い回さない)`
      )
    const wait: Wait = {
      id,
      purpose,
      phase: st.phase ?? "",
      startedAt: new Date().toISOString()
    }
    if (flags["task-id"]) wait.taskId = flags["task-id"]
    st.waits = [...(st.waits ?? []), wait]
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // 報告を書いてから消す順序を、waits/<id>.md の有無で守らせる
  if (cmd === "wait-done") {
    const id = flags.id
    if (!id) fail("--id が必要です")
    if (!SLUG_RE.test(id)) fail(`不正な --id: ${id}`)
    const latest = load()
    const st = latest.state
    const waits = st.waits ?? []
    if (!waits.some((w) => w.id === id)) fail(`待ち ${id} はありません`)
    if (!fs.existsSync(waitReport(latest, id)))
      fail(
        `${waitReport(latest, id)} がありません。返答の本文を書いてから wait-done してください`
      )
    st.waits = waits.filter((w) => w.id !== id)
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // wait-clear は状態を問わず通す。消した待ちを出力する
  if (cmd === "wait-clear") {
    const latest = load()
    const cleared = latest.state.waits ?? []
    latest.state.waits = []
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state, cleared })
  }

  // resume 時の再判定で、連携するサービスを変えるときに使う(計画書 §2)。
  // imageUpload もサービスで決まるので、1 回で書き換える。
  if (cmd === "set-integration") {
    const services = servicesOf(flags)
    const upload = imageUpload(flags, services)
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const st = latest.state
    const issues = [
      st.issue,
      ...(st.subs ?? []).filter((e) => !e.dropped).map((e) => e.issue)
    ]
    if (!issues.every((i) => issueFits(i, st.ticket, services.ticket)))
      fail(
        `ticket を ${st.ticket} から ${services.ticket} に変えられません。記録済みの課題が、変えた後のサービスの課題を指さないためです。ticket を戻して続けるか、run を止めて新しい slug の intent で始めてください`
      )
    // 課題を記録した run では、同じサービスの中で置き場を変えない。番号が別の課題を指すためである
    if (services.ticket !== st.ticket || issues.every((i) => i === null))
      Object.assign(st, ticketTarget(root, services.ticket))
    Object.assign(st, services)
    latest.state.imageUpload = upload
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "record-attempt") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    const latest = load()
    // 回数を数えるだけで、上限は持たない。1.0.x の state に残る limits も読まない
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const ph = latest.state.phases[phase]
    ph.attempts = (ph.attempts ?? 0) + 1
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // init --intent-only の run を、intent の pass-gate の後に終える(設計書 §6.1.3)。
  // outcome の自動同期は PR も run ブランチも無い run を扱わないので、
  // awaiting_outcome を経ずに completed にする。
  if (cmd === "close") {
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    if (st.branch !== null)
      fail(
        `close は branch が null の run(init --intent-only)でだけ使えます(branch: ${st.branch})`
      )
    if (st.phases.intent.status !== "passed")
      fail(`intent が passed ではありません(${st.phases.intent.status})`)
    for (const [name, ph] of Object.entries(st.phases))
      if (
        name !== "intent" &&
        ph.status !== "pending" &&
        !isModeSkipped(st, name)
      )
        fail(`フェーズ ${name} が pending ではありません(${ph.status})`)
    st.status = "completed"
    st.stopReason = flags.reason ?? null
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  if (cmd === "finalize") {
    const latest = load()
    const { adjust } = latest.state.phases
    const skipAdjust =
      latest.state.adjustEnabled === false && adjust.status === "pending"
    for (const [name, ph] of Object.entries(latest.state.phases)) {
      if (name === "finalize" || (name === "adjust" && skipAdjust)) continue
      if (ph.status !== "passed")
        fail(
          name === "adjust"
            ? `adjust が未完了です(${ph.status})。codiel-state adjust-start --slug ${latest.state.runId} で adjust に入り、人と会話してから codiel-state adjust-end --to continue で終えてください`
            : `フェーズ ${name} が未完了です(${ph.status})`
        )
    }
    if (skipAdjust) {
      Object.assign(adjust, {
        status: "passed",
        verdict: "SKIPPED",
        note: "adjust が無効の run"
      })
      latest.state.phase = "finalize"
    }
    latest.state.phases.finalize.status = "passed"
    latest.state.status = "awaiting_outcome"
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  if (cmd === "record-outcome") {
    const latest = load(true)
    const outcome = flags.outcome
    if (!["approved", "rejected", "incident"].includes(outcome))
      fail(`不正な outcome: ${outcome}`)
    // 1.2 以前の置き場の run は、awaiting_outcome の run と、completed / rejected の
    // run への incident だけを受け付け、読んだ形のまま書き戻す(1.3 設計書 2.2)
    if (latest.legacy) {
      const st = latest.state.status
      const terminalIncident =
        outcome === "incident" && (st === "completed" || st === "rejected")
      if (st !== "awaiting_outcome" && !terminalIncident)
        fail(legacyMessage(flags.slug, latest.state))
    }
    if (
      !["awaiting_outcome", "completed", "rejected"].includes(
        latest.state.status
      )
    )
      fail(`outcome を記録できる状態ではありません(${latest.state.status})`)
    if (outcome === "approved") latest.state.status = "completed"
    if (outcome === "rejected") latest.state.status = "rejected"
    if (outcome === "incident")
      latest.state.incidents.push({
        at: new Date().toISOString(),
        note: flags.note ?? null
      })
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // 並列実装のステップ(--kind step)と、test-code・test-loop の仕様のディレクトリ
  // (--kind test-code・test-loop)を登録する(計画書 §6.2)。pending のものは、dev-plan の
  // 差し戻し後の登録し直しで上書きする。testLoop.units は、前の巡で merged になった要素も
  // 次の巡の修正のために登録し直せる(設計書 §6.7)。キーの位置は変わらないので k も変わらない。
  if (cmd === "step-add") {
    const kind = stepKind(flags)
    const isStep = kind === "step"
    const id = flags.id
    if (!id) fail("--id が必要です")
    if (isStep && !SLUG_RE.test(id)) fail(`不正な --id: ${id}`)
    if (!isStep && !isSpecDirId(id))
      fail(
        `不正な --id: ${id}。${kind} には units/・e2e/frontend/・e2e/backend/・e2e/cli/ で始まる仕様のディレクトリの ID を渡してください`
      )
    if (!isStep && ("deps" in flags || bools.has("final")))
      fail(`${kind} には --deps と --final を指定できません`)
    const files = jsonList(flags, "files", isStep)
    if (isStep && files.length === 0)
      fail("--files には触るファイルを 1 つ以上渡してください")
    for (const f of files)
      if (f.startsWith("/") || f.split("/").includes(".."))
        fail(`--files には repoRoot 相対の glob を渡してください: ${f}`)
    const deps = jsonList(flags, "deps", isStep)
    const final = bools.has("final")
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const table = stepTable(latest.state, kind)
    const prev = table[id]
    const reAddable =
      prev?.status === "pending" ||
      (kind === "test-loop" && prev?.status === "merged")
    if (prev && !reAddable)
      fail(`${kind} ${id} は ${prev.status} のため登録し直せません`)
    table[id] = {
      status: "pending",
      files,
      deps,
      final,
      group: null,
      worktree: null,
      branch: null,
      commits: { base: null, head: null },
      attempts: 0
    }
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // ステップと仕様のディレクトリの状態を、計画書 §6.2 の表の遷移だけで進める
  if (cmd === "step-update") {
    const kind = stepKind(flags)
    const id = flags.id
    if (!id) fail("--id が必要です")
    const to = oneOf(flags, "status", STEP_STATUSES)
    // タスクレビューは 1.3 で廃止した(Issue #369)。古い手順のまま渡されたら、黙って進めずに止める
    for (const old of ["review", "review-summary"])
      if (old in flags)
        fail(
          `--${old} は 1.3 で廃止しました。単位ごとのタスクレビューは無くなったので、付けずに呼んでください`
        )
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    const step = stepTable(st, kind)[id]
    if (!step) fail(`${kind} ${id} は登録されていません`)
    const accepts = STEP_TRANSITIONS[`${step.status}>${to}`]
    if (!accepts)
      fail(`${kind} ${id} は ${step.status} から ${to} へ遷移できません`)
    // 報告を書かずに状態だけを進める run を止める(Issue #144)。
    // 見るのはファイルの存在と空でないことだけで、内容は検査しない。
    // worktree を記録した要素は、報告の置き場の名前が worktree の名前に決まる(delegation-env.md)
    const unit =
      step.worktree === null
        ? null
        : path.posix.basename(normalizeRel(step.worktree))
    // サブの中の単位は、担当が自分で進める。ファイルを書き写す相手がいないので、報告を要約で受けて
    // state に残す。Workflow の中のエージェントは、報告の名前のファイルを Write で書けない
    const wantsSummary =
      subTarget !== null && step.status === "running" && to === "reviewing"
    if (subTarget && "report" in flags)
      fail(
        "--sub を付けた step-update では --report を指定できません。報告は --summary <要約> で渡してください"
      )
    if ("summary" in flags && !wantsSummary)
      fail(
        subTarget
          ? `--summary は、${kind} ${id} の ${step.status} から ${to} への遷移では指定できません`
          : "--summary は --sub を付けた step-update でだけ指定できます"
      )
    if (wantsSummary) {
      const text = (flags.summary ?? "").trim()
      if (text === "")
        fail(
          `--summary が必要です。${kind} ${id} の報告の要約を1文以上で渡してください`
        )
      step.summary = text
    }
    if (!subTarget && step.status === "running" && to === "reviewing")
      requireStepFile(root, latest, flags.report, {
        flag: "report",
        file: "report.md",
        pattern: /^report\.md$/,
        what: `${kind} ${id} の報告`,
        unit
      })
    const record: Record<string, string> = {}
    for (const name of STEP_RECORD_FLAGS) {
      if (!(name in flags)) continue
      // サブの中の単位は、サブの worktree の上で直列に進める。単位ごとの worktree は持たない
      if (subTarget)
        fail(`--${name} は --sub を付けた step-update では指定できません`)
      if (!accepts.includes(name))
        fail(
          `--${name} は ${step.status} から ${to} への遷移では指定できません`
        )
      if (!flags[name]) fail(`--${name} に値が必要です`)
      record[name] = flags[name]
    }
    if (record.worktree && path.isAbsolute(record.worktree))
      fail(
        `--worktree には repoRoot 相対のパスを渡してください: ${record.worktree}`
      )
    // worktree のパスは run の中で一意にする(設計書 §6.6.3)。hook は worktree の記録との
    // 一致で要素を引くので、3 つの表のほかの要素がすでに記録したパスを拒否する。
    if (record.worktree) {
      const wt = normalizeRel(record.worktree)
      const tables = {
        step: st.implement?.steps,
        "test-code": st.testCode?.units,
        "test-loop": st.testLoop?.units
      }
      for (const [k, table] of Object.entries(tables))
        for (const [otherId, other] of Object.entries(table ?? {}))
          if (
            other !== step &&
            other.worktree !== null &&
            normalizeRel(other.worktree) === wt
          )
            fail(
              `--worktree ${record.worktree} は ${k} ${otherId} がすでに記録しています`
            )
    }
    // やり直しの前に worktree とブランチを消したので、記録も消す
    if (step.status === "failed" && to === "pending") {
      step.worktree = null
      step.branch = null
      step.commits = { base: null, head: null }
      delete step.summary
    }
    if (record.worktree) step.worktree = record.worktree
    if (record.branch) step.branch = record.branch
    if (record.base) step.commits.base = record.base
    if (record.head) step.commits.head = record.head
    step.status = to
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // implement.steps だけを対象に実行の順序を出し、各ステップの group を記録する
  // (設計書 §6.6.2)。testCode.units と testLoop.units は対象外(仕様のディレクトリの
  // 同時実行は spec.md の parallel で決まる)。
  if (cmd === "waves") {
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    const steps = latest.state.implement?.steps ?? {}
    let plan: ReturnType<typeof planWaves> = { groups: [], final: [] }
    try {
      plan = planWaves(steps)
    } catch (e) {
      fail((e as Error).message)
    }
    plan.groups.forEach((g, index) => {
      for (const id of g.steps) steps[id].group = { index, mode: g.mode }
    })
    plan.final.forEach((id, index) => {
      steps[id].group = { index, mode: "final" }
    })
    if (latest.state.implement) writeState(latest.statePath, latest.state)
    return ok(plan)
  }

  // ARCHITECTURE のパスとドメインマップの状態を JSON 1 行で返す。run を要しない。
  // 起点は --dir か cwd(root はメインの作業ツリーなので使わない)
  if (cmd === "doc-paths") {
    const dir = flags.dir ?? process.cwd()
    const p = resolveDocPaths(dir)
    const d = readDomainsResult(dir)
    process.stdout.write(
      `${JSON.stringify({ architecture: p.architecture, domains: d.domains, unreadable: d.unreadable, warnings: [...p.warnings, ...d.warnings] })}\n`
    )
    return undefined
  }

  // .codiel/config.json の testsDir・runsDir・ticket・vcs・ticketProject・hosts を返す(設計書 §6.13.4)。run を要しない
  if (cmd === "config") {
    try {
      return ok(readCodielConfig(root))
    } catch (e) {
      fail((e as Error).message)
    }
  }

  // .gitignore に要る行と、足りない行を返す(設計書 §6.15.5)。run を要しない。
  // .gitignore は書かない(書くのは /codiel:init)
  if (cmd === "gitignore") {
    let testsDir = ""
    try {
      testsDir = readCodielDirs(root).testsDir
    } catch (e) {
      fail((e as Error).message)
    }
    const required = gitignoreLines(testsDir)
    return ok({
      path: ".gitignore",
      required,
      missing: missingGitignoreLines(root, required)
    })
  }

  // test-loop・fix-loop でテストの保護を外す(設計書 §6.13.6)。
  // テストが broken か、所見がテストに向くと確かめたときだけ使う
  if (cmd === "set-test-edit") {
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    if (
      (st.phase !== "test-loop" && st.phase !== "fix-loop") ||
      st.phases[st.phase].status !== "in_progress"
    )
      fail(
        `set-test-edit は test-loop か fix-loop が in_progress のときだけ使えます(phase: ${st.phase}、status: ${st.phase ? st.phases[st.phase].status : "-"})`
      )
    st.testEdit = true
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // clear-test-edit は状態を問わず通す。保護を外したまま残さないため
  if (cmd === "clear-test-edit") {
    const latest = load()
    delete latest.state.testEdit
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  fail(`不明なコマンド: ${cmd}`)
}
