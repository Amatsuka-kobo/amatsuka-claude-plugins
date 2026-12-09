#!/usr/bin/env node
// サブ Issue を親 Issue に GitHub の Sub-issues API でつなぎ、結果を JSON 1 行で stdout に出す。
// 使い方: node link-sub-issue.mjs --repo <owner/repo> --parent <番号> --child <番号>
// 終了コードは成功が 0、失敗が 1。gh は引数の配列で呼び、シェルを経由しない。
// Sub-issues API が要るのは Issue の「番号」ではなく内部「ID」なので、先に子の内部 ID を取る。
import { spawnSync } from "node:child_process"

function fail(step: string, error: string): never {
  console.log(JSON.stringify({ ok: false, step, error }))
  process.exit(1)
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? undefined : process.argv[i + 1]
}

function issueNumber(name: string): number {
  const raw = arg(name)
  // 桁の多い数字は Number が指数の表記にするので、安全な整数の範囲に限る
  if (!/^[1-9]\d*$/.test(raw ?? "") || !Number.isSafeInteger(Number(raw)))
    fail("args", `--${name} は正の整数で指定してください: ${raw ?? "(未指定)"}`)
  return Number(raw)
}

const repo = arg("repo")
// repo は API のパスに入る。`..`、クエリ、エンコードした文字、gh が置き換える `{owner}` の形で
// 別のパスを組み立てさせないよう、GitHub の owner と repo に使える文字だけを受ける
const REPO_PART = /^[A-Za-z0-9_.-]+$/
const repoParts = (repo ?? "").split("/")
if (
  repoParts.length !== 2 ||
  !repoParts.every((x) => REPO_PART.test(x) && x !== "." && x !== "..")
)
  fail(
    "args",
    `--repo は owner/repo の形で指定してください: ${repo ?? "(未指定)"}`
  )
const parent = issueNumber("parent")
const child = issueNumber("child")
if (parent === child)
  fail("args", `--parent と --child が同じ番号です: ${parent}`)

// gh が固まったときに止まり続けないための上限(ミリ秒)
const GH_TIMEOUT_MS = 30000

// gh が無いときと、上限を超えたときの spawnSync は、例外を投げず status: null を返す
function gh(
  ...args: string[]
): { ok: true; stdout: string } | { ok: false; error: string } {
  const res = spawnSync("gh", args, {
    encoding: "utf8",
    timeout: GH_TIMEOUT_MS
  })
  if (res.status === 0) return { ok: true, stdout: res.stdout }
  return {
    ok: false,
    error: (
      res.stderr ||
      res.stdout ||
      String(res.error ?? "gh の実行に失敗")
    ).trim()
  }
}

const childRes = gh("api", `repos/${repo}/issues/${child}`)
if (!childRes.ok) fail("get-child", childRes.error)
let childId: unknown
try {
  childId = (JSON.parse(childRes.stdout) as { id?: unknown }).id
} catch (e) {
  fail(
    "get-child",
    `応答の JSON を読めません: ${e instanceof Error ? e.message : String(e)}`
  )
}
// 内部 ID は次の呼び出しの引数に入る。正の安全な整数だけを受ける
if (!Number.isSafeInteger(childId) || (childId as number) <= 0)
  fail("get-child", `子 Issue の内部 ID を取得できません: ${String(childId)}`)

// -F は値を数値として送る(-f は文字列になり API に拒否される)
const linkRes = gh(
  "api",
  "-X",
  "POST",
  `repos/${repo}/issues/${parent}/sub_issues`,
  "-F",
  `sub_issue_id=${childId}`
)
if (!linkRes.ok) fail("link", linkRes.error)

console.log(JSON.stringify({ ok: true, parent, child, subIssueId: childId }))
