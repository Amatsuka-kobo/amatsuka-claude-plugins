#!/usr/bin/env node
import { findActiveRun, stoppedAdjustRuns } from "../codiel-state.js"
import {
  emit,
  findMainRoot,
  ghPostPhaseProblem,
  pass,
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
// hooks/hooks.json の matcher と同じ正規表現にする。
const TARGET_TOOL_RE =
  /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(issue_write|create_issue|update_issue|update_issue_body|add_issue_comment|update_issue_comment|create_pull_request|update_pull_request|update_pull_request_body|create_pull_request_review|pull_request_review_write|submit_pending_pull_request_review|add_comment_to_pending_review|add_pull_request_review_comment|add_reply_to_pull_request_comment)$/

// adjust の途中で止めた run のブランチを照らす PR の作成。push_files・create_or_update_file・
// delete_file は hooks.json の matcher に入っていないので、ここでは扱わない(#435)
const PR_CREATE_TOOL_RE =
  /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__create_pull_request$/

try {
  const input = await readStdin()
  // adjust の途中で止めた run は、reopen で戻るまで、そのブランチの PR を作らせない。
  // head が分からない・解析できない呼び出しも拒む。ブランチ名は大文字と小文字を区別せずに照らす
  if (PR_CREATE_TOOL_RE.test(input.tool_name ?? "")) {
    const cwd = input.cwd ?? process.cwd()
    const stopped = stoppedAdjustRuns(findMainRoot(cwd))
    if (stopped.length > 0) {
      const raw = input.tool_input?.head
      const name =
        typeof raw === "string" && raw !== "" && !/[$`(~^@]/.test(raw)
          ? raw.slice(raw.lastIndexOf(":") + 1).toLowerCase()
          : null
      if (name === null || stopped.some((r) => r.branch.toLowerCase() === name))
        emit(
          "deny",
          `adjust の途中で止めた run(${stopped.map((r) => r.runId).join(", ")})のブランチの PR の作成は拒みます。codiel-state reopen --slug <slug> --to adjust で adjust に戻るか、adjust 以外へ戻す codiel-state reopen --slug <slug> --to <フェーズ>(adjustBaseHead が消える)で再開してから行ってください`
        )
    }
  }
  if (!TARGET_TOOL_RE.test(input.tool_name ?? "")) pass()

  // run はメインの作業ツリーで探す。cwd が worktree の中でも同じ run に届く(設計書 §6.8 の (a))
  const cwd = input.cwd ?? process.cwd()
  const run = findActiveRun(findMainRoot(cwd))
  // findActiveRun は active / awaiting_human の run しか返さない。
  // guard-bash と同じく、人間の判断待ち中も投稿を防ぐため status では分岐しない。
  if (!run) pass()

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
