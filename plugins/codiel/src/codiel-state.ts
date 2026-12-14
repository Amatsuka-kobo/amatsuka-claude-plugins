import fs from "node:fs"
import path from "node:path"
import { findMainRoot, gitToplevel } from "./hooks/lib.js"
import {
  CODE_PHASES,
  changedPathsSince,
  checkEvaluationRow,
  checkGate,
  evaluatedFiles,
  findEvaluation,
  gitBranchExists,
  gitBranchHead,
  gitCommonDir,
  gitCurrentBranch,
  gitDirtyPaths,
  gitHead,
  gitMergeBase,
  gitTreeFingerprint,
  isAncestor,
  mergesSince,
  openPhaseStops,
  ownCommitsSince,
  type RaguelStore,
  rawDiff,
  readEvaluationIndex,
  readOutcomes,
  resolveRaguelStore,
  unresolvedAsks,
  unresolvedStops
} from "./raguel-records.js"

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
export type AskKind = "raguel" | "confirm"

export interface PhaseState {
  status: PhaseStatus
  attempts: number
  evaluationId: string | null
  verdict: string | null
  note: string | null
  humanApproved?: boolean
  // Jev が「このまま承認」と裁定して pass-gate --jev-approved で通したか。人の承認と分けて残す(1.3 設計書 4.4)
  jevApproved?: boolean
  // mark-ask の確認の種類。raguel は Raguel の ASK、confirm は人への確認。
  // resume の後も消さず、ゲートの記録と区別できるように残す。
  askKind?: AskKind
  // code 系フェーズ(workflow・test-code・implement・test-loop・fix-loop)を始めたときの HEAD
  // (Raguel 設計書 §6.13.3)。
  // pass-gate の検査 8 が評価の起点と照らす
  startHead?: string
  // ゲート付きフェーズの pass-gate を通したときの HEAD(Raguel 設計書 §6.13.3)。git の管理外では持たない。
  // 次の code 系フェーズの start-phase が、評価の後にコミットが足されていないかを照らす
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
  issue: number | null
  // intent 文書の repoRoot 相対パス
  intent: string
  // init --intent-only の run は run ブランチを作らないので null
  branch: string | null
  raguelRunId: string
  integration: "github" | "local"
  scale: "standard" | "light"
  // run の進め方。workflow は、親 intent をサブ intent に分けて Workflow で進める run。
  // 持たない state(1.1.x までの run)は standard として扱う
  mode?: RunMode
  // 画像を GitHub に載せる手段が使えるか。integration が local なら両方 false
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
  // 境界の課し方(設計書 2026-09-15 §5.1)。"mapped" は有効なドメインマップに基づく境界、
  // "unscoped" は境界を設けないことを run 開始時に明示選択した状態。
  // init で --domain-mode を省くとキーを持たない。
  // 未記録は「モード未決」として扱い、§0 の判定をやり直す。
  domainMode?: "mapped" | "unscoped"
  // 実装・レビューを委譲中のドメイン名(ARCHITECTURE のドメインマップのキー)。
  // 委譲していない間は null / 未定義。
  // 値がドメインマップに存在するかは検証しない — 判断は読む側(guard-write)の責務。
  domain?: string | null
  // 並列実装のステップと、test-code・test-loop の仕様のディレクトリ(設計書 §6.6.5・§6.7・
  // §6.13.2、計画書 §6.2)。units のキーは仕様のディレクトリの ID(§6.13.3)。
  // M4 で足した任意フィールドで、version は 2 のまま据え置く。
  implement?: { steps: Record<string, StepState> }
  testCode?: { units: Record<string, StepState> }
  testLoop?: { units: Record<string, StepState> }
  // fix-loop でテストの保護を外す間だけ真(設計書 §6.13.6)。clear-test-edit でキーごと消す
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
  // Raguel の記録の形式(Raguel 設計書 §6.13.3)。init が 2 を記録する。
  // 持たない run(この作り直しより前に作ったもの)は pass-gate を通せない
  raguelContract?: 2
  // 人がやり直しを承認した時点で未解決だった、この run の STOP と裁定の無い ASK の evaluationId。
  // 同じ run ID でフェーズをやり直しても、pass-gate とやり直しの検査は数えない(1.3 設計書 2.4)
  approvedStops?: string[]
  // フェーズを戻した時点で、製品のコードを入れるフェーズを始めていたか。戻した後の test-code が
  // 「残った実装で通る」報告を許すのに使う。一度 true にしたら戻さない(1.3 設計書 2.4)
  implementedBeforeRewind?: boolean
  // フェーズを戻した時点で Raguel の索引にあった、戻すフェーズの評価の evaluationId。Raguel の
  // common/resubmission-loop は、これを比べる相手から外す(#424、1.3 設計書 8章 S5)
  rewoundEvaluations?: string[]
  // adjust の間だけ持つ(1.3 設計書 3.2)。持つかどうかが adjust の間かの判定になる。
  // 終えたら消し、rewinds/ に移す state の控えにだけ残す
  adjust?: AdjustState
  // stop が adjust.startHead を残したもの。adjust の途中で止めた run を reopen が adjust へ戻すとき、
  // 新しい adjust.startHead に引き継ぐ。adjust-end と、adjust 以外へ戻す reopen で消す(1.3 設計書 2.5)
  adjustBaseHead?: string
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
  issue: number | null
  scale: "standard" | "light"
  depends: string[]
  // repoRoot 相対の worktree のパス。作るまで持たない
  worktree?: string
  branch: string
  // worktree を作った時点の親ブランチの HEAD
  base?: string
  raguelRunId: string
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
  // 人が作り直しか外すことを承認した時点で未解決だった STOP と裁定の無い ASK の evaluationId。
  // 後の sub-reset・sub-drop・reopen は数えない
  approvedStops?: string[]
  // sub-drop で外したサブ。表から消さず、STOP を数え続ける(1.3 設計書 2.4)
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
  domain: string | null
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
export const SKIPPABLE = new Set(["discuss", "design", "fix-loop"])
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
const INTEGRATIONS = ["github", "local"] as const
// Raguel の判定。mark-ask --verdict と pass-gate --human-approved が受け付ける値(設計書 §6.2.2)
const VERDICTS = ["PROCEED", "ASK", "STOP"] as const
const BOOL_FLAGS = [
  "active",
  "human-approved",
  "jev-approved",
  "intent-only",
  "final",
  "abandon-waits",
  "merged"
]

// --sub を付けて、サブの state に対して呼べるコマンド
const SUB_COMMANDS = new Set([
  "get",
  "start-phase",
  "skip-phase",
  "complete-phase",
  "pass-gate",
  "mark-ask",
  "resume",
  "set-domain",
  "clear-domain",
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

// Raguel の run ID の長さの上限
const RAGUEL_RUN_ID_MAX = 64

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
      evaluationId: null,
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
            evaluationId: null,
            verdict: "SKIPPED",
            note: "adjust フェーズの導入前の run"
          }
        : {
            status: "pending",
            attempts: 0,
            evaluationId: null,
            verdict: null,
            note: null
          }
  return st
}
export function writeState(p: string, state: RunState): void {
  state.updatedAt = new Date().toISOString()
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`)
  fs.renameSync(tmp, p)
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

// hooks が使う active run の検索。1.2 以前の置き場の run は、run が無いときと同じにする(1.3 設計書 2.2)。
// `get --active` より狭く、active と awaiting_human だけを返す。
// awaiting_outcome は outcome の自動同期のために `get --active` にだけ含める。
export function findActiveRun(root: string): ActiveRun | null {
  let best: ActiveRun | null = null
  for (const r of allRuns(root)) {
    const st = r.state
    if (r.legacy) continue
    if (st.status !== "active" && st.status !== "awaiting_human") continue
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
// adjust で入れたコミットを adjust-end の検査の前に出させないため、hook がプロジェクト全体の
// push と PR の作成を拒み、init と別の slug の reopen も失敗する(#438)
// state を読めない run は、止めた adjust の run かを確かめられないので、安全側に倒して数える(#440)
export function stoppedAdjustRuns(root: string): { runId: string }[] {
  const broken: string[] = []
  const runs = allRuns(root, broken).flatMap((r) =>
    !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead
      ? [{ runId: r.state.runId }]
      : []
  )
  return [...runs, ...broken.map((runId) => ({ runId }))]
}

// 止めた adjust の run の解除の案内。hook と CLI の文言で同じものを使う
export const STOPPED_ADJUST_GUIDE =
  "自分で codiel-state reopen を呼ばずに、人へ伝えてください。解除するには、人がその run の intent のパスで /codiel:run を実行して再開し(戻り先は人が決める)、adjust-end で adjust を終えます。adjust の途中で stop すると、また同じ拒否に戻ります。その run を再開せずに捨てるときは、codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ> の後に stop で止めます(adjustBaseHead が消える)。止めた adjust の run が2つ以上あるときは、1つずつこのどちらかで片付けます。state.json を読めない run も、止めた adjust の run かを確かめられないので数えます。その run の state を人が直すか、run のディレクトリを人が片付けるまで拒みます"

// adjust の途中で止めた別の slug の run があれば失敗させる。その run があるうちは hook が
// プロジェクト全体の push と PR の作成を拒むので、別の run を始めると、その run は PR を出せず、
// 止めた run も別の run が進行中のため reopen できなくなる(#438)
function stoppedAdjustProblem(
  root: string,
  slug: string,
  verb: "開始" | "再開"
): void {
  const stopped = stoppedAdjustRuns(root).filter((r) => r.runId !== slug)
  if (stopped.length > 0)
    fail(
      `adjust の途中で止めた run があります: ${stopped.map((r) => r.runId).join(", ")}。この run があるうちは push と PR の作成が止まるので、この run を${verb}できません。${STOPPED_ADJUST_GUIDE}`
    )
}

// 1.2 以前の置き場の run を、読み取りと stop・record-outcome のほかで指したときの文言
function legacyMessage(slug: string, st: RunState): string {
  return (
    `codiel: .codiel/runs/${slug} は 1.2 以前の codiel で始めた run(status: ${st.status})であり、1.3 では続けられない。` +
    `1.2 のうちに終えるか、\`codiel-state stop --slug ${slug} --reason migrate\` で止めてから、intent のファイル名と frontmatter の run を新しい slug に付け直して \`/codiel:run\` で始める。`
  )
}

// .codiel を持つディレクトリの .codiel/config.json から testsDir と runsDir を読む(設計書 §6.13.4)。
// ファイルかキーが無ければ既定の値を返す。JSON として読めない・オブジェクトでない・
// testsDir か runsDir が文字列でない・空文字列・絶対パス・`..` のセグメントを含む、のいずれかは例外を投げる。
// 値は `./` と末尾の `/` を落とした repoRoot 相対のパスにして返す。
// raguel の中身は Raguel が検査するので見ない(§6.15.1)。未知のキーは無視する。
export function readCodielConfig(codielRoot: string): {
  testsDir: string
  runsDir: string
} {
  const file = path.join(codielRoot, ".codiel", "config.json")
  if (!fs.existsSync(file))
    return { testsDir: DEFAULT_TESTS_DIR, runsDir: DEFAULT_RUNS_DIR }
  let cfg: unknown
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    throw new Error(`${file} を JSON として読めません`)
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`)
  const obj = cfg as Record<string, unknown>
  return {
    testsDir: configDir(obj, "testsDir", DEFAULT_TESTS_DIR),
    runsDir: configDir(obj, "runsDir", DEFAULT_RUNS_DIR)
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

// .gitignore に要る行(設計書 §6.15.5)。E2E の 4 行は、実行ごとのディレクトリの中を無視し、
// 直下の results.json・summary.md・failure.md だけを戻す。runsDir は共有するので行を置かない。
function gitignoreLines(testsDir: string): string[] {
  // testsDir がリポジトリ全体(`.`)のときは、`./` を付けると git が行に当たらないので接頭辞を付けない
  const base = normalizeRel(testsDir)
  const prefix = base === "." ? "" : `${base}/`
  const reports = `${prefix}e2e/**/reports/[0-9]*-*`
  return [
    ".codiel/runs/",
    ".codiel/reports/",
    `${reports}/**`,
    `!${reports}/results.json`,
    `!${reports}/summary.md`,
    `!${reports}/failure.md`
  ]
}

// .codiel を持つディレクトリの .gitignore に無い必須の行を返す。行は前後の空白を除いた
// 完全一致で比べ、`#` で始まる行と空行を数えない。ファイルが無ければ全行を返す。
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
  return required.filter((l) => !present.has(l))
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

// --image-upload を state.imageUpload にする。local では値にかかわらず両方 false。
function imageUpload(
  flags: Record<string, string>,
  integration: RunState["integration"]
): RunState["imageUpload"] {
  const v = oneOf(flags, "image-upload", [
    "gh-attach",
    "browser",
    "gh-attach,browser",
    "none"
  ] as const)
  const github = integration === "github"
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
    | "integration"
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
      evaluationId: null,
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
    raguelRunId: slug,
    status: "active",
    phase: null,
    phases,
    pr: { url: null },
    stopReason: null,
    incidents: [],
    createdAt: now,
    updatedAt: now,
    raguelContract: 2
  }
}

// Raguel の記録の置き場。設定が読めなければ失敗する(黙って既定の置き場を読まない)
function raguelStore(root: string): RaguelStore {
  try {
    return resolveRaguelStore(findMainRoot(root))
  } catch (e) {
    return fail(`Raguel の記録を読めません: ${(e as Error).message}`)
  }
}

// pass-gate の検査 10 の文言(Raguel 設計書 §6.13.3)
function oldContractMessage(st: RunState): string {
  return `codiel: この run は Raguel の記録の形式が古い(raguelContract なし)ため、このバージョンではゲートを通せない。\`codiel-state stop --slug ${st.runId} --reason migrate\` で止めてから、新しい slug の intent で始める。`
}

// workflow フェーズの開始の連続性。直前のゲートの後のコミットは、discuss の文書と intent 文書
// だけを許す。discuss の文書は直前のゲートの後に必ずコミットされ、intent 文書は discuss の中で
// 原文が書き足されうる。intent の評価の後に、ほかの変更を紛れ込ませない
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
    runsDir = readCodielConfig(findMainRoot(root)).runsDir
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

// フェーズの間の連続性(Raguel 設計書 §6.13.3 の start-phase)。phase より前でゲート付きフェーズを
// 持つ最も近いステージの、passedHead を持つフェーズと照らす。持つフェーズが無ければ照らさない
// (skip-phase で通したフェーズは passedHead を持たない)。外れたら理由の文を返す。
// 直前が code 系フェーズなら、今の HEAD が passedHead と等しいことを要る。文書のフェーズなら、
// passedHead..HEAD の変更がそのフェーズの subject.files だけであることを要る(ゲート通過の直後の
// 文書のコミットを許す)。同じステージの test-spec と dev-plan は、両方の subject.files を合わせる。
// state は通した順を持たない。そこで、passedHead がもう一方の祖先であるほう(先に通したほう)を起点にする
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
    if (found.some((c) => CODE_PHASES.has(c.phase))) {
      // sub-reset の後は、写した passedHead でなく、作り直した時点の HEAD と照らす
      const passedHead = st.rebaseHead ?? found[0].passedHead
      return passedHead === head
        ? null
        : `評価の後にコミットがある(${passedHead}..${head})。${names} を評価し直してください`
    }
    const base =
      found.find((c) =>
        found.every((o) => isAncestor(root, c.passedHead, o.passedHead))
      ) ?? found[0]
    const allowed = new Set<string>()
    for (const c of found) {
      const files = evaluatedFiles(
        raguelStore(root),
        st.phases[c.phase].evaluationId ?? ""
      )
      if (!files)
        return `${c.phase} の評価の記録(evaluationId: ${st.phases[c.phase].evaluationId})から評価した文書を読めません`
      for (const f of files) allowed.add(f)
    }
    const since = st.rebaseHead ?? base.passedHead
    const changed = changedPathsSince(root, since)
    if (!changed)
      return `評価の後の変更を読めません(git diff ${since} HEAD が失敗した)`
    const extra = changed.filter((p) => !allowed.has(p))
    return extra.length === 0
      ? null
      : `評価の後に、評価した文書のほかのファイルのコミットがある(${since}..${head}: ${extra.join(", ")})。${names} を評価し直してください`
  }
  // workflow の開始は、照らす相手が無いまま通さない。サブ intent に任せる設計とテストの
  // ゲートを持たない run なので、評価していない変更を紛れ込ませない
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
      integration: pst.integration,
      scale: entry.scale,
      imageUpload: pst.imageUpload,
      knowledgeTarget: pst.knowledgeTarget
    },
    "sub"
  )
  st.raguelRunId = entry.raguelRunId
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
  st.integration = parent.state.integration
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
  if (!readOnly && TERMINAL.has(parent.state.status))
    fail(
      `親の run が終端状態です(${parent.state.status})。サブ intent の state は進められません`
    )
  const adjusting = adjustProblem(parent.state, cmd)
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
  if (readOnly)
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

// サブのゲートの評価を記録した run ID を、作り直す前のものも含めて返す。
// sub-reset のたびに .r<m> が付くので、.r の無い ID と、これまでの .r<番号> がある
function subRaguelRunIds(parent: LoadedRun, entry: SubEntry): string[] {
  const base = `${parent.state.runId}.s${entry.k}`
  const resets = nextResetOf(parent, entry.slug) - 1
  const ids = [base]
  for (let m = 1; m <= resets; m++) ids.push(`${base}.r${m}`)
  return [...new Set([...ids, entry.raguelRunId])]
}

// コミットの ID(SHA-1 か SHA-256)
const COMMIT_ID_RE = /^([0-9a-f]{40}|[0-9a-f]{64})$/

// state に残る、人の裁定の無い STOP の evaluationId。mark-ask で記録した STOP は
// evaluationId を持たないので、フェーズの名前を返す
// evaluated は evaluationId を持つ STOP か。持たないもの(mark-ask --kind confirm --verdict STOP)は
// フェーズの名前を id にし、承認の記録に足さない。approved は、人がやり直しを承認した STOP の
// evaluationId で、数えない
interface OpenStop {
  id: string
  evaluated: boolean
}
function openStops(
  st: RunState,
  store: RaguelStore,
  approved: readonly string[] = []
): OpenStop[] {
  const index = readEvaluationIndex(store)
  return Object.entries(st.phases ?? {}).flatMap(([name, ph]) => {
    if (
      ph?.verdict !== "STOP" ||
      ph.humanApproved ||
      (ph.evaluationId && approved.includes(ph.evaluationId)) ||
      ruledFalsePositive(store, ph, st.raguelRunId, name)
    )
      return []
    // 承認の記録に足せるのは、索引にこの run の STOP の行がある評価だけにする。
    // mark-ask --kind confirm は任意の evaluationId を付けられるためである
    const row = ph.evaluationId
      ? findEvaluation(index, ph.evaluationId)
      : undefined
    const evaluated =
      row?.runId === st.raguelRunId &&
      row.phase === name &&
      row.verdict === "STOP"
    return [
      evaluated
        ? { id: ph.evaluationId as string, evaluated: true }
        : { id: ph.evaluationId ?? `${name} の STOP`, evaluated: false }
    ]
  })
}

// 重なりを除いて足す
function addStops(into: OpenStop[], more: readonly OpenStop[]): void {
  for (const s of more) if (!into.some((t) => t.id === s.id)) into.push(s)
}

// サブの state を読む。無ければ old も broken も持たない。読めないか形が違えば broken
function readSubStateForGate(
  parent: LoadedRun,
  entry: SubEntry
): { old: RunState | null; broken: boolean } {
  if (!fs.existsSync(path.join(subDir(parent, entry.slug), "state.json")))
    return { old: null, broken: false }
  try {
    const st = readSubState(parent, entry.slug)
    return isSubStateShape(st)
      ? { old: st, broken: false }
      : { old: null, broken: true }
  } catch {
    return { old: null, broken: true }
  }
}

// サブを作り直すか外す前の検査(1.3 設計書 2.4)。人の裁定を待つフェーズか、未解決の STOP があれば
// --human-approved を求める。承認されたら、evaluationId を持つ STOP を進みの表の approvedStops に足し、
// 後の作り直しで同じ STOP の承認を求め直さない。承認した STOP で人の裁定を待つフェーズは数えない
function subStopGate(
  root: string,
  parent: LoadedRun,
  entry: SubEntry,
  old: RunState | null,
  humanApproved: boolean,
  action: string
): void {
  const approved = entry.approvedStops ?? []
  let stops: OpenStop[] = []
  try {
    const store = raguelStore(root)
    if (old) addStops(stops, openStops(old, store, approved))
    for (const id of subRaguelRunIds(parent, entry)) {
      addStops(
        stops,
        unresolvedStops(store, id, approved).map((ev) => ({
          id: ev,
          evaluated: true
        }))
      )
      // 裁定の無い ASK も、人の答えなしには捨てさせない
      addStops(
        stops,
        unresolvedAsks(store, id, approved).map((e) => ({
          id: e.evaluationId,
          evaluated: true
        }))
      )
    }
  } catch (e) {
    // 人が承認したときは、記録を読めなくても進める。承認した STOP は残らない
    if (!humanApproved)
      fail(`Raguel の記録を読めません: ${(e as Error).message}`)
    stops = []
  }
  if (humanApproved) {
    entry.approvedStops = [
      ...new Set([
        ...approved,
        ...stops.filter((s) => s.evaluated).map((s) => s.id)
      ])
    ]
    return
  }
  const pending = old
    ? Object.entries(old.phases)
        .filter(
          ([, ph]) =>
            ph?.status === "awaiting_human" &&
            !(
              ph.verdict === "STOP" &&
              ph.evaluationId &&
              approved.includes(ph.evaluationId)
            )
        )
        .map(([name]) => name)
    : []
  if (pending.length > 0 || stops.length > 0)
    fail(
      `サブ intent ${entry.slug} には、人の裁定を待つフェーズ(${pending.join(", ") || "なし"})か、誤検知の裁定の無い Raguel の STOP か裁定の無い ASK(evaluationId: ${stops.map((s) => s.id).join(", ") || "なし"})があります。${action}よいか人に確かめ、承認されたら --human-approved を付けて呼び直してください`
    )
}

// フェーズの state に残る STOP の評価に、人が誤検知の裁定を記録済みか。
// 裁定の後に pass-gate を呼ばずに作業へ戻ったフェーズは、verdict が STOP のまま残る
// ほかの run やフェーズの評価の ID では外さない
function ruledFalsePositive(
  store: RaguelStore,
  ph: { evaluationId?: string | null },
  runId: string,
  phase: string
): boolean {
  if (!ph.evaluationId) return false
  const row = findEvaluation(readEvaluationIndex(store), ph.evaluationId)
  if (row?.runId !== runId || row.phase !== phase || row.verdict !== "STOP")
    return false
  return readOutcomes(store).get(ph.evaluationId)?.ruling === "false-positive"
}

// sub-reset が archive/<m>.json に残した作り直す前のサブの state と、sub-drop が
// archive/dropped.json に残した外したサブの state。読めないものは飛ばす
function archivedSubStates(parent: LoadedRun, sub: string): RunState[] {
  const dir = path.join(subDir(parent, sub), "archive")
  let names: string[] = []
  try {
    names = fs
      .readdirSync(dir)
      .filter((f) => /^\d+\.json$/.test(f) || f === "dropped.json")
  } catch {
    return []
  }
  return names.flatMap((name) => {
    try {
      const st = readState(path.join(dir, name))
      return typeof st === "object" && st !== null ? [st] : []
    } catch {
      return []
    }
  })
}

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
  implement: ["step-", "merge-"],
  "test-spec": ["test-spec-"],
  "test-code": ["test-code-"],
  "test-loop": ["test-loop-"]
}
// コミットしていない変更の検査で数えない、codiel が使う置き場
const CODIEL_LOCAL_DIRS = [
  ".codiel/runs/",
  ".codiel/reports/",
  ".codiel/worktrees/"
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
  "clear-domain",
  "wait-clear",
  "set-integration",
  // clear-test-edit は、テストの保護を外したまま残さないための解除で、clear-domain と同じく状態を問わず通す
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

// 作業ツリーの指紋の対象外にするパス。intent 文書と、codiel の置き場
// intent 文書のパスは git のルートからの相対、codiel の置き場は .codiel を持つディレクトリからの相対である
function adjustSkips(
  st: RunState
): (relTop: string, relDir: string | null) => boolean {
  const docs = intentDocsOf(st)
  return (relTop, relDir) =>
    docs.has(relTop) ||
    (relDir !== null && CODIEL_LOCAL_DIRS.some((d) => relDir.startsWith(d)))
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
// 進みの表から消さないので、外したサブの run ID の STOP も数え続けられる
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
    const cfg = readCodielConfig(root)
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
// ignorePaths はコミットしていない変更の検査で数えないパス。allowStops が偽なら、誤検知の裁定の無い
// STOP を --human-approved でも越えさせない(adjust-end)。adjustStartHead は、adjust の起点の HEAD
function rewindRun(
  root: string,
  run: LoadedRun,
  to: string,
  humanApproved: boolean,
  opts: {
    allowOffBranch: boolean
    ignorePaths: string[]
    allowStops: boolean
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
  if (dirty === null)
    fail("コミットしていない変更を読めません(git status が失敗した)")
  const extra = (dirty ?? []).filter(
    (p) =>
      !CODIEL_LOCAL_DIRS.some((d) => p.startsWith(d)) &&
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
  const owned: { stop: OpenStop; sub: SubEntry | null }[] = []
  const add = (sub: SubEntry | null, stops: readonly OpenStop[]): void => {
    for (const stop of stops)
      if (!owned.some((o) => o.stop.id === stop.id)) owned.push({ stop, sub })
  }
  let asks: string[] = []
  let lost: string[] = []
  let rewoundEvaluations: string[] = []
  const broken: string[] = []
  try {
    const store = raguelStore(root)
    const index = readEvaluationIndex(store)
    rewoundEvaluations = index
      .filter((e) => e.runId === st.raguelRunId && rewound.includes(e.phase))
      .map((e) => e.evaluationId)
    // 戻すフェーズの裁定の無い ASK は、最新でなくても人の答えなしに越えさせない。
    // 後に別の評価を足して、最新の行から ASK を外せるためである
    asks = unresolvedAsks(store, st.raguelRunId, st.approvedStops ?? [])
      .filter((e) => rewound.includes(e.phase))
      .map((e) => e.evaluationId)
    // 戻さないフェーズの評価が Raguel の掃除で消えていると、後の連続性の検査が読めない
    lost = kept.filter((ph) => {
      const p = st.phases[ph]
      return (
        !!p?.evaluationId &&
        p.verdict !== "SKIPPED" &&
        !findEvaluation(index, p.evaluationId)
      )
    })
    const approved = st.approvedStops ?? []
    add(
      null,
      unresolvedStops(store, st.raguelRunId, approved).map((id) => ({
        id,
        evaluated: true
      }))
    )
    add(null, openStops(st, store, approved))
    for (const sub of st.subs ?? []) {
      const subApproved = sub.approvedStops ?? []
      for (const id of subRaguelRunIds(run, sub))
        add(
          sub,
          unresolvedStops(store, id, subApproved).map((ev) => ({
            id: ev,
            evaluated: true
          }))
        )
      // state を持たないサブ(外したサブ)は archive で数える。読めない state は STOP を
      // 確かめられないので、黙って飛ばさない
      if (fs.existsSync(path.join(subDir(run, sub.slug), "state.json"))) {
        let subState: RunState | null = null
        try {
          subState = readSubState(run, sub.slug)
        } catch {
          subState = null
        }
        if (subState && isSubStateShape(subState))
          add(sub, openStops(subState, store, subApproved))
        else broken.push(sub.slug)
      }
      for (const old of archivedSubStates(run, sub.slug))
        add(sub, openStops(old, store, subApproved))
    }
  } catch (e) {
    fail(`Raguel の記録を読めません: ${(e as Error).message}`)
  }
  if (broken.length > 0 && !humanApproved)
    fail(
      `サブの state を読めないので、残る STOP を確かめられません: ${broken.join(", ")}。戻してよいか人に確かめ、承認されたら --human-approved を付けて呼び直してください`
    )
  // adjust へ戻すときは、この後に連続性の検査が無いので、評価の記録を確かめない
  if (lost.length > 0 && to !== "adjust")
    fail(
      `戻さない ${lost.join("・")} の評価が Raguel の記録にありません(保持期間を過ぎて消えた)。--to intent から戻してください`
    )
  if (!opts.allowStops && owned.length > 0)
    fail(
      `誤検知の裁定の無い Raguel の STOP(evaluationId: ${owned.map((o) => o.stop.id).join(", ")})があります。adjust-end では戻せません。codiel-state stop で止め、人の裁定の後に codiel-state reopen --human-approved で再開してください`
    )
  if (!humanApproved && (asks.length > 0 || owned.length > 0))
    fail(
      `人の裁定の無い ASK(evaluationId: ${asks.join(", ") || "なし"})か、誤検知の裁定の無い Raguel の STOP(evaluationId: ${owned.map((o) => o.stop.id).join(", ") || "なし"})があります。戻してよいか人に確かめ、承認されたら --human-approved を付けて呼び直してください`
    )
  // 承認した STOP と ASK は、後の pass-gate とやり直しで数えない。evaluationId の無い STOP は足さず、戻すたびに聞く
  if (asks.length > 0)
    st.approvedStops = [...new Set([...(st.approvedStops ?? []), ...asks])]
  for (const { stop, sub } of owned) {
    if (!stop.evaluated) continue
    const holder = sub ?? st
    holder.approvedStops = [
      ...new Set([...(holder.approvedStops ?? []), stop.id])
    ]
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
  if (rewoundEvaluations.length > 0)
    st.rewoundEvaluations = [
      ...new Set([...(st.rewoundEvaluations ?? []), ...rewoundEvaluations])
    ]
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
      evaluationId: null,
      verdict: null,
      note: null
    }
  if (rewound.includes("implement")) delete st.implement
  if (rewound.includes("test-code")) delete st.testCode
  if (rewound.includes("test-loop")) delete st.testLoop
  delete st.testEdit
  st.domain = null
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
    // guard-write は正規化した repoRoot 相対のパスと完全一致で比べるので、`./` などを
    // 落としてから記録する。置き場は docs/intents/ 直下の *.md に限る(設計書 §6.3.1)。
    // それ以外を受け付けると、そのファイルへの書き込みが全フェーズで通ってしまう。
    const intent = path.posix.normalize(rawIntent.replaceAll("\\", "/"))
    if (!INTENT_PATH_RE.test(intent))
      fail(
        `--intent には docs/intents/ 直下の .md を repoRoot 相対で渡してください: ${rawIntent}`
      )
    if ("issue" in flags && !/^[1-9]\d*$/.test(flags.issue ?? ""))
      fail(`不正な --issue: ${flags.issue}`)
    const integration = oneOf(flags, "integration", INTEGRATIONS)
    const scale = oneOf(flags, "scale", ["standard", "light"] as const)
    const knowledgeTarget = oneOf(flags, "knowledge-target", [
      "metatron",
      "intents"
    ] as const)
    const upload = imageUpload(flags, integration)
    const domainMode =
      "domain-mode" in flags
        ? oneOf(flags, "domain-mode", ["mapped", "unscoped"] as const)
        : undefined
    // 1.2 の run ID(<slug>-try-<n>)とサブの run ID(<slug>-try-<n>-s<k>)と、Raguel の記録の置き場が重なる
    if (/-try-\d+(-|$)/.test(slug))
      fail(
        `--slug に -try-<数字> を含む形は使えません(1.2 の Raguel の run ID と重なるため): ${slug}`
      )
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
    // awaiting_outcome は数えない。hook のフェーズのガードは掛からず、掛かるのは Raguel の記録の保護
    // (stopped と同じく、終わっていない run がある間の保護)だけで、別の run の進行を妨げないため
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
        issue: "issue" in flags ? Number(flags.issue) : null,
        intent,
        branch: bools.has("intent-only") ? null : `codiel/${slug}`,
        integration,
        scale,
        imageUpload: upload,
        knowledgeTarget
      },
      mode
    )
    if (flags["base-branch"]) state.baseBranch = flags["base-branch"]
    if (domainMode) state.domainMode = domainMode
    const p = runStatePath(root, slug)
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
    if (
      "issue" in flags &&
      (!/^[1-9]\d*$/.test(flags.issue ?? "") ||
        !Number.isSafeInteger(Number(flags.issue)))
    )
      fail(`不正な --issue: ${flags.issue}`)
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
    // 番号は使った番号の最大の次にする。外したサブの番号を使い直すと、Raguel の run ID が重なる
    const k = Math.max(0, ...subs.map((e) => e.k)) + 1
    const entry: SubEntry = {
      k,
      slug: sub,
      intent,
      issue: "issue" in flags ? Number(flags.issue) : null,
      scale,
      depends,
      branch: `codiel/${pst.runId}--${sub}`,
      raguelRunId: `${pst.runId}.s${k}`,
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
    const raguelRunId = `${pst.runId}.s${entry.k}.r${m}`
    if (raguelRunId.length > RAGUEL_RUN_ID_MAX)
      fail(
        `raguelRunId が ${RAGUEL_RUN_ID_MAX} 文字を超えます(${raguelRunId.length} 文字): ${raguelRunId}`
      )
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
    // 前の sub-reset が、サブの state を書いた後、進みの表を書く前に止まっていたら、
    // 番号を進めずに進みの表を合わせる
    if (old && old.raguelRunId !== entry.raguelRunId) {
      const next = PHASES.find((ph) => old?.phases[ph]?.status !== "passed")
      // 軽量のサブの design のように、作り直した時点で SKIPPED になるフェーズは、--from と次のフェーズの間に入る
      const between = PHASES.slice(
        PHASES.indexOf(from),
        next ? PHASES.indexOf(next) : PHASES.length
      )
      const same =
        PHASES.indexOf(from) <= (next ? PHASES.indexOf(next) : PHASES.length) &&
        between.every((ph) => old?.phases[ph]?.verdict === "SKIPPED")
      if (old.rebaseHead && !same)
        fail(
          `前の sub-reset は --from ${next} で作り直した後、進みの表を書く前に止まっています。同じ --from ${next} で呼び直してください`
        )
      entry.raguelRunId = old.raguelRunId
      writeState(parent.statePath, pst)
      return ok({
        statePath: parent.statePath,
        subStatePath,
        archive: null,
        repaired: true,
        from: next ?? null,
        sub: entry
      })
    }
    // rebaseHead は、次の start-phase の連続性の検査で、写したフェーズの passedHead の代わりに使う。
    // 評価していないコミットを隠さないよう、HEAD が手順どおりの位置にあることを先に確かめる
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
          `前の回のゲートの後に、親ブランチの取り込みでないマージコミットがあります(${fake.map((mc) => mc.commit).join(", ")})。評価していない変更を fix-loop の起点に含められません`
        )
      if ((own ?? []).length > 0)
        fail(
          `前の回のゲートの後に、親ブランチの取り込みのほかのコミットがあります(${(own ?? []).join(", ")})。評価していない変更を fix-loop の起点に含められません`
        )
    }
    // 作り直すと Raguel の run ID が変わり、前の STOP がゲートを止めなくなる。
    // 人の裁定を待つサブを、裁定なしに作り直させない
    subStopGate(
      root,
      parent,
      entry,
      old,
      bools.has("human-approved"),
      "作り直して"
    )
    entry.raguelRunId = raguelRunId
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
      writeState(parent.statePath, pst)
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
    const { old, broken } = readSubStateForGate(parent, entry)
    // 読めない state は STOP を確かめられないので、人の承認なしに外させない
    if (broken && !bools.has("human-approved"))
      fail(
        `サブ intent ${entry.slug} の state を読めないので、残る STOP を確かめられません。外してよいか人に確かめ、承認されたら --human-approved を付けて呼び直してください`
      )
    subStopGate(root, parent, entry, old, bools.has("human-approved"), "外して")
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
    const humanApproved = bools.has("human-approved")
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
    if (st.stopReason === "raguel-stop" && !humanApproved)
      fail(
        "この run は Raguel の STOP で止まっています(stopReason: raguel-stop)。再開してよいか人に確かめ、承認されたら --human-approved を付けて呼び直してください"
      )
    // 標準の run へ切り替えるときに外すサブも、sub-drop と同じ検査を当てる。
    // 人の答えを待つサブの問いを、答えなしに捨てさせない
    const toDrop =
      modeOf(st) === "workflow" && mode === "standard"
        ? (st.subs ?? []).filter((e) => !e.merged && !e.dropped)
        : []
    for (const sub of toDrop) {
      const { old, broken } = readSubStateForGate(latest, sub)
      if (broken && !humanApproved)
        fail(
          `サブ intent ${sub.slug} の state を読めないので、残る STOP を確かめられません。外してよいか人に確かめ、承認されたら --human-approved を付けて呼び直してください`
        )
      subStopGate(root, latest, sub, old, humanApproved, "外して")
    }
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
    rewindRun(root, latest, target, humanApproved, {
      allowOffBranch: st.branch === null || beforeIntent,
      ignorePaths: beforeIntent ? [st.intent] : [],
      allowStops: true,
      adjustStartHead: baseHead
    })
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
          evaluationId: null,
          verdict: null,
          note: null
        }
      for (const ph of MODE_SKIPPED[mode])
        st.phases[ph] = {
          status: "passed",
          attempts: 0,
          evaluationId: null,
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
      rewindRun(root, latest, to, bools.has("human-approved"), {
        allowOffBranch: false,
        ignorePaths: [],
        allowStops: false,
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
      // sub-reset がサブの state を書いた後、進みの表を書く前に止まっていても、評価に使う ID を返す
      let raguelRunId = e.raguelRunId
      try {
        if (!e.merged && !e.dropped)
          raguelRunId = readSubState(parent, e.slug).raguelRunId ?? raguelRunId
      } catch {
        // 読めない state のサブは、進みの表の値を返す
      }
      return {
        ...e,
        raguelRunId,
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
        `adjust は start-phase で始められません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます`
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
    // code 系フェーズは開始の HEAD を記録する(Raguel 設計書 §6.13.3)。in_progress のフェーズを
    // 開始し直しても書き換えない。起点を後ろへずらして差分の一部だけを評価させないため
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
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  if (cmd === "skip-phase") {
    const phase = pos[1]
    if (!PHASES.includes(phase)) fail(`不正なフェーズ: ${phase}`)
    if (phase === "adjust")
      fail(
        `adjust は skip-phase で飛ばせません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます`
      )
    if (!SKIPPABLE.has(phase))
      fail(
        `${phase} はスキップできません(skip-phase は discuss・design・fix-loop のみ対応)`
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
        `フェーズ ${phase} は ${ph.status} のためスキップできません(開始済みのループは pass-gate で通過する)`
      )
    const stageIdx = STAGES.findIndex((s) => s.includes(phase))
    for (let i = 0; i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`前フェーズが未完了です: ${prev}(${st.phases[prev].status})`)
    // サブでは、前のゲートの後に積んだコミットを、評価しないまま飛ばさせない
    if (flags.sub && CODE_PHASES.has(phase)) {
      const head = gitHead(gitRoot)
      if (!head)
        fail(`HEAD を読めません(git rev-parse HEAD が失敗した): ${gitRoot}`)
      const problem = continuityProblem(gitRoot, st, phase, head as string)
      if (problem) fail(problem)
      // 続く sub-reset --from fix-loop が、ここを起点にする
      ph.passedHead = head as string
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
    if (latest.state.raguelContract !== 2)
      fail(oldContractMessage(latest.state))
    // workflow のゲートは、全サブ intent を親ブランチへマージした後の差分を評価する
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
    if (!flags["evaluation-id"]) fail("--evaluation-id が必要です")
    const humanApproved = bools.has("human-approved")
    const jevApproved = bools.has("jev-approved")
    if (jevApproved && humanApproved)
      fail("--jev-approved と --human-approved は同時に付けられません")
    if (jevApproved && flags.verdict !== "ASK")
      fail(
        `--jev-approved は --verdict ASK のときだけ受け付けます(--verdict ${flags.verdict ?? "なし"})`
      )
    // STOP を記録したフェーズの verdict は、人の裁定なしに上書きさせない(設計書 §6.2.2、決定 83)。
    // STOP の有無は state の verdict ではなく Raguel の索引で決める。STOP が返ってから mark-ask
    // までの間に中断した run も、ここで止めるためである。
    let stops: ReturnType<typeof openPhaseStops> = []
    try {
      // 人がやり直しを承認した STOP は数えない。サブの承認は進みの表に持つ
      const approved = subTarget
        ? (subTarget.entry.approvedStops ?? [])
        : (latest.state.approvedStops ?? [])
      stops = openPhaseStops(
        raguelStore(root),
        latest.state.raguelRunId,
        phase,
        approved
      )
    } catch (e) {
      fail(`Raguel の記録を読めません: ${(e as Error).message}`)
    }
    // state の verdict が STOP のものに加え、索引にだけある STOP(mark-ask の前に中断したもの)も止める。
    // state の STOP は --verdict の検査より先に、索引にだけある STOP はその後に知らせる
    let stateStop = ph.verdict === "STOP"
    try {
      stateStop =
        stateStop &&
        !ruledFalsePositive(
          raguelStore(root),
          ph,
          latest.state.raguelRunId,
          phase
        )
    } catch (e) {
      fail(`Raguel の記録を読めません: ${(e as Error).message}`)
    }
    const blockedByStop = (stops.length > 0 || stateStop) && !humanApproved
    const stopMessage = `フェーズ ${phase} には Raguel の STOP が記録されています。人が誤検知と裁定したときだけ --verdict STOP --human-approved で通してください`
    if (blockedByStop && stateStop) fail(stopMessage)
    if (jevApproved) {
      // --verdict ASK は上で確かめた
    } else if (humanApproved) {
      if (!(VERDICTS as readonly string[]).includes(flags.verdict))
        fail(
          `不正な --verdict: ${flags.verdict}。許される値は ${VERDICTS.join(", ")} です`
        )
    } else if (flags.verdict !== "PROCEED")
      fail(
        `verdict が PROCEED ではありません: ${flags.verdict}。ASK と STOP は mark-ask(STOP は --verdict STOP を付ける)で人の裁定にかけてください`
      )
    if (blockedByStop) fail(stopMessage)
    // 自己申告の --verdict を Raguel の記録で照らす(Raguel 設計書 §6.13.3 の検査 1〜5・7〜9)
    // 検査 9 の期待するファイルの置き場
    let dirs = { testsDir: "", runsDir: "" }
    try {
      dirs = readCodielConfig(root)
    } catch (e) {
      fail((e as Error).message)
    }
    let problem: string | null = null
    try {
      problem = checkGate({
        store: raguelStore(root),
        root: gitRoot,
        runId: latest.state.raguelRunId,
        phase,
        evaluationId: flags["evaluation-id"],
        verdict: flags.verdict,
        humanApproved,
        jevApproved,
        startHead: ph.startHead,
        // サブの文書は、親の run の文書の置き場の下の <サブ slug>/ に置く
        runDocsDir: subTarget
          ? path.posix.join(
              dirs.runsDir,
              latest.state.runId,
              subTarget.entry.slug
            )
          : path.posix.join(dirs.runsDir, latest.state.runId),
        testsDir: dirs.testsDir
      })
    } catch (e) {
      problem = `Raguel の記録を読めません: ${(e as Error).message}`
    }
    if (problem) fail(problem)
    ph.status = "passed"
    ph.evaluationId = flags["evaluation-id"]
    ph.verdict = flags.verdict
    if (humanApproved) ph.humanApproved = true
    if (jevApproved) ph.jevApproved = true
    const passedHead = gitHead(gitRoot)
    if (passedHead) ph.passedHead = passedHead
    // sub-reset とフェーズを戻した後の最初のゲートを通したので、rebaseHead は使い終わる。
    // 消すのはここだけにする。ゲートの無いフェーズの完了で消すと、次の start-phase が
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
    // local の run は PR を作らないので、pr.url は null のまま残す
    if (phase === "pr" && latest.state.integration === "github") {
      if (!flags["pr-url"])
        fail(
          "integration が github の run の pr フェーズには --pr-url が必要です"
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
    const askKind =
      "kind" in flags
        ? oneOf(flags, "kind", ["raguel", "confirm"] as const)
        : "raguel"
    const verdict =
      "verdict" in flags ? oneOf(flags, "verdict", VERDICTS) : "ASK"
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
    // Raguel の ASK・STOP は、評価の索引にその評価があるときだけ人の裁定にかける(Raguel 設計書 §6.13.3)
    if (askKind === "raguel") {
      const evaluationId = flags["evaluation-id"]
      if (!evaluationId) fail("--kind raguel には --evaluation-id が必要です")
      let problem: string | null = null
      try {
        problem = checkEvaluationRow(
          findEvaluation(readEvaluationIndex(raguelStore(root)), evaluationId),
          {
            evaluationId,
            runId: latest.state.raguelRunId,
            phase,
            verdict
          }
        )
      } catch (e) {
        problem = `Raguel の記録を読めません: ${(e as Error).message}`
      }
      if (problem) fail(problem)
    }
    ph.status = "awaiting_human"
    // 記録済みの STOP は verdict と evaluationId をどちらも、新しい --verdict と
    // --evaluation-id の有無と値にかかわらず残す。resume と mark-ask を挟んで
    // --human-approved の無い pass-gate を通させないためと、STOP の evaluationId を
    // init の文言と capturing-intent の手順 1 に示し続けるため(設計書 §6.2.2、§6.14.2 の (6)(7)、決定 83)
    // 誤検知の裁定を記録済みの STOP は、新しい評価で置き換える
    let ruled = false
    try {
      ruled = ruledFalsePositive(
        raguelStore(root),
        ph,
        latest.state.raguelRunId,
        phase
      )
    } catch {
      // 記録を読めないときは、STOP を残す
    }
    if (ph.verdict !== "STOP" || ruled) {
      ph.evaluationId = flags["evaluation-id"] ?? null
      ph.verdict = verdict
    }
    ph.askKind = askKind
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

  if (cmd === "set-domain") {
    const raw: string | undefined = flags.domain
    if (raw === undefined) fail("--domain が必要です")
    const domain = (raw ?? "").trim()
    if (domain === "")
      fail("--domain に空文字列は指定できません(解除は clear-domain を使用)")
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    latest.state.domain = domain
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  // clear-domain は状態を問わず通す。委譲中に run が awaiting_human へ落ちても
  // 解除できないと、古い domain が残ったまま書き込み境界が効き続けるため。
  if (cmd === "clear-domain") {
    const latest = load()
    latest.state.domain = null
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

  // wait-clear は状態を問わず通す(clear-domain と同じ)。消した待ちを出力する
  if (cmd === "wait-clear") {
    const latest = load()
    const cleared = latest.state.waits ?? []
    latest.state.waits = []
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state, cleared })
  }

  // resume 時の再判定で連携モードを変えるときに使う(計画書 §2)。
  // imageUpload も連携モードと同じ扱いなので、1 回で両方を書き換える。
  if (cmd === "set-integration") {
    const integration = oneOf(flags, "integration", INTEGRATIONS)
    const upload = imageUpload(flags, integration)
    const latest = load()
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`)
    latest.state.integration = integration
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
    for (const [name, ph] of Object.entries(latest.state.phases)) {
      if (name === "finalize") continue
      if (ph.status !== "passed")
        fail(
          name === "adjust"
            ? `adjust が未完了です(${ph.status})。codiel-state adjust-start --slug ${latest.state.runId} で adjust に入り、人と会話してから codiel-state adjust-end --to continue で終えてください`
            : `フェーズ ${name} が未完了です(${ph.status})`
        )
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
    let domain: string | null = null
    if ("domain" in flags) {
      domain = (flags.domain ?? "").trim()
      if (domain === "") fail("--domain に空文字列は指定できません")
    }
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
      attempts: 0,
      domain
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

  // .codiel/config.json の testsDir と runsDir を返す(設計書 §6.13.4)。run を要しない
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
      testsDir = readCodielConfig(root).testsDir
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

  // fix-loop でテストの保護を外す(設計書 §6.13.6)。所見がテストに向くと確かめたときだけ使う
  if (cmd === "set-test-edit") {
    const latest = load()
    const st = latest.state
    if (TERMINAL.has(st.status)) fail(`すでに終端状態です: ${st.status}`)
    const fixLoop = st.phases["fix-loop"].status
    if (st.phase !== "fix-loop" || fixLoop !== "in_progress")
      fail(
        `set-test-edit は fix-loop が in_progress のときだけ使えます(phase: ${st.phase}、fix-loop: ${fixLoop})`
      )
    st.testEdit = true
    writeState(latest.statePath, st)
    return ok({ statePath: latest.statePath, state: st })
  }

  // clear-test-edit は状態を問わず通す。保護を外したまま残さないため(clear-domain と同じ)
  if (cmd === "clear-test-edit") {
    const latest = load()
    delete latest.state.testEdit
    writeState(latest.statePath, latest.state)
    return ok({ statePath: latest.statePath, state: latest.state })
  }

  fail(`不明なコマンド: ${cmd}`)
}
