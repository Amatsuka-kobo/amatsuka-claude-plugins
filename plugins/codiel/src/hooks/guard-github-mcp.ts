#!/usr/bin/env node
import {
  findActiveRun,
  STOPPED_ADJUST_GUIDE,
  stoppedAdjustRuns
} from "../codiel-state.js"
import {
  emit,
  findMainRoot,
  ghPostPhaseProblem,
  pass,
  pushPhaseProblem,
  readStdin
} from "./lib.js"

const MARKER = "<!-- codiel:generated -->"

// GitHub MCP で Issue・PR へ本文を書き込むツール。本文の引数名はいずれも body である。
// 対象は 2026-09-27 に次の定義で確かめた。
// - github/github-mcp-server の README.md(既定のツール)と docs/feature-flags.md
//   (issues_granular・pull_requests_granular で有効になるツール)。同リポジトリの
//   main の原文で確かめた。
// - 旧 @modelcontextprotocol/server-github(servers-archived)の update_issue。
// サーバー名に github を含むことを条件にし、Linear など別の MCP の同名のツールには掛けない。
// サーバー名は利用者が付けるので、github の大文字小文字は区別しない(例 mcp__GitHub__…)。
// ブランチへファイルを書き込む push_files・create_or_update_file・delete_file も対象にし、push と同じに
// 判定する(#435。github/github-mcp-server の README.md の既定のツールで確かめた)。
// hooks/hooks.json の matcher と同じ正規表現にする。
const TARGET_TOOL_RE =
  /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(push_files|create_or_update_file|delete_file|issue_write|create_issue|update_issue|update_issue_body|add_issue_comment|update_issue_comment|create_pull_request|update_pull_request|update_pull_request_body|create_pull_request_review|pull_request_review_write|submit_pending_pull_request_review|add_comment_to_pending_review|add_pull_request_review_comment|add_reply_to_pull_request_comment)$/

// adjust の途中で止めた run があれば拒む、PR の作成とブランチへの書き込み
const PR_CREATE_TOOL_RE =
  /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__create_pull_request$/
const FILE_WRITE_TOOL_RE =
  /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(push_files|create_or_update_file|delete_file)$/

try {
  const input = await readStdin()
  // adjust の途中で止めた run が1つでもあれば、再開して adjust-end を通すまで、head を問わず PR を作らせない
  const fileWrite = FILE_WRITE_TOOL_RE.test(input.tool_name ?? "")
  if (PR_CREATE_TOOL_RE.test(input.tool_name ?? "") || fileWrite) {
    const cwd = input.cwd ?? process.cwd()
    const stopped = stoppedAdjustRuns(findMainRoot(cwd))
    if (stopped.length > 0)
      emit(
        "deny",
        `adjust の途中で止めた run(${stopped.map((r) => r.runId).join(", ")})があるので、${fileWrite ? "ブランチへの書き込み" : "PR の作成"}は拒みます。${STOPPED_ADJUST_GUIDE}`
      )
  }
  if (!TARGET_TOOL_RE.test(input.tool_name ?? "")) pass()

  // run はメインの作業ツリーで探す。cwd が worktree の中でも同じ run に届く(設計書 §6.8 の (a))
  const cwd = input.cwd ?? process.cwd()
  const run = findActiveRun(findMainRoot(cwd))
  // findActiveRun は active / awaiting_human の run しか返さない。
  // guard-bash と同じく、人間の判断待ち中も投稿を防ぐため status では分岐しない。
  if (!run) pass()

  // ブランチへの書き込みは push と同じフェーズで受ける。本文を持たないので、マーカーは見ない。
  // workflow フェーズでは、宛先のブランチを guard-bash の決まった形の push でしか確かめないので拒む
  if (fileWrite) {
    if (run.state.mode === "workflow" && run.state.phase === "workflow")
      emit(
        "deny",
        "workflow フェーズの間は、GitHub MCP でブランチへ書き込めません。push は git push で行ってください"
      )
    const problem = pushPhaseProblem(run.state)
    if (problem) emit("deny", problem)
    pass()
  }

  // 作成の 3 ツールには gh と同じフェーズの検査を当てる。コメント・更新・レビューは gh と同じく掛けない。
  // issue_write は github-mcp-server の仕様で method が create か update を取り、create だけが作成である。
  const tool = (input.tool_name ?? "").replace(/^.*__/, "")
  const kind =
    tool === "create_pull_request"
      ? "pr"
      : tool === "create_issue" ||
          (tool === "issue_write" && input.tool_input?.method === "create")
        ? "issue"
        : null
  const problem = kind && ghPostPhaseProblem(kind, run.state)
  if (problem) emit("deny", problem)
  // run 中の PR には codiel ラベルを求めるが、create_pull_request はラベルを受け取らない
  if (kind === "pr")
    emit(
      "deny",
      "GitHub MCP の PR の作成はラベルを付けられません。run 中の PR は `gh pr create --label codiel` で作成してください"
    )

  const body = input.tool_input?.body
  // 本文の引数を持たない呼び出し(reaction だけの add_issue_comment など)は通す。
  if (typeof body !== "string") pass()

  if (!body.includes(MARKER))
    emit(
      "deny",
      `GitHub MCP の投稿にはマーカーが必要です。本文に ${MARKER} を含めて投稿し直してください。`
    )
  pass()
} catch (e) {
  emit(
    "ask",
    `guard-github-mcp の内部エラー(フェイルクローズド): ${(e as Error).message}`
  )
}
