import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { bundledScript } from "../testing/run-ts.js"

const SCRIPT = bundledScript(
  new URL("../link-sub-issue.ts", import.meta.url).pathname
)

// 偽の gh を PATH の先頭に置く。受け取った引数を 1 行ずつ log に記録し、
// 引数に GET_FAIL / POST_FAIL を含む呼び出しだけ失敗させる。
function run(
  args: string[],
  opts: { childBody?: string; fail?: "get" | "post"; noGh?: boolean } = {}
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "link-sub-issue-"))
  const log = path.join(dir, "calls.log")
  const gh = path.join(dir, "gh")
  fs.writeFileSync(
    gh,
    `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$*" in
  *-X*) [ "${opts.fail === "post"}" = true ] && { echo "post denied" >&2; exit 1; }; echo '{}' ;;
  *) [ "${opts.fail === "get"}" = true ] && { echo "not found" >&2; exit 1; }; printf '%s' '${opts.childBody ?? '{"id":9001}'}' ;;
esac
`
  )
  fs.chmodSync(gh, 0o755)
  // noGh は、gh が PATH に無い環境を作る
  if (opts.noGh) fs.rmSync(gh)
  const res = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: opts.noGh ? dir : `${dir}${path.delimiter}${process.env.PATH}`
    }
  })
  const calls = fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n")
    : []
  fs.rmSync(dir, { recursive: true, force: true })
  return { status: res.status, out: JSON.parse(res.stdout.trim()), calls }
}

const ok = ["--repo", "o/r", "--parent", "10", "--child", "11"]

test("子の内部 ID を取得し、-F で数値のまま親につなぐ", () => {
  const r = run(ok)
  expect(r.status).toBe(0)
  expect(r.out).toEqual({ ok: true, parent: 10, child: 11, subIssueId: 9001 })
  expect(r.calls).toEqual([
    "api repos/o/r/issues/11",
    "api -X POST repos/o/r/issues/10/sub_issues -F sub_issue_id=9001"
  ])
})

test("出力は JSON 1 行である", () => {
  const res = spawnSync(process.execPath, [SCRIPT, "--repo", "bad"], {
    encoding: "utf8"
  })
  expect(res.stdout.trim().split("\n")).toHaveLength(1)
})

test.each([
  [["--repo", "bad", "--parent", "1", "--child", "2"]],
  [["--repo", "o/r", "--parent", "0", "--child", "2"]],
  [["--repo", "o/r", "--parent", "1", "--child", "x"]],
  [["--repo", "o/r", "--parent", "1"]],
  [["--repo", "o/..", "--parent", "1", "--child", "2"]],
  [["--repo", "../x", "--parent", "1", "--child", "2"]],
  [["--repo", "o/r?per_page=1", "--parent", "1", "--child", "2"]],
  [["--repo", "o/r%2f..", "--parent", "1", "--child", "2"]],
  [["--repo", "{owner}/{repo}", "--parent", "1", "--child", "2"]],
  [["--repo", "o/r/x", "--parent", "1", "--child", "2"]],
  [["--repo", "o/r", "--parent", "1", "--child", "9".repeat(21)]],
  [["--repo", "o/r", "--parent", "3", "--child", "3"]]
])("引数が不正なら gh を呼ばず exit 1: %j", (args) => {
  const r = run(args)
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({ ok: false, step: "args" })
  expect(r.calls).toEqual([])
})

test("子の取得に失敗したらつながず exit 1", () => {
  const r = run(ok, { fail: "get" })
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({
    ok: false,
    step: "get-child",
    error: "not found"
  })
  expect(r.calls).toHaveLength(1)
})

test("内部 ID が整数でなければ exit 1", () => {
  const r = run(ok, { childBody: '{"id":"abc"}' })
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({ ok: false, step: "get-child" })
  expect(r.calls).toHaveLength(1)
})

test("つなぎに失敗したら exit 1", () => {
  const r = run(ok, { fail: "post" })
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({ ok: false, step: "link", error: "post denied" })
})

test.each([
  '{"id":0}',
  '{"id":-1}',
  '{"id":1e21}',
  '{"id":1.5}',
  '{"id":"9001"}',
  "not json"
])("子の内部 ID が正の整数でなければ、つながずに exit 1: %s", (childBody) => {
  const r = run(ok, { childBody })
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({ ok: false, step: "get-child" })
  expect(r.calls).toEqual(["api repos/o/r/issues/11"])
})

test("gh が無ければ exit 1 で、失敗した段を返す", () => {
  const r = run(ok, { noGh: true })
  expect(r.status).toBe(1)
  expect(r.out).toMatchObject({ ok: false, step: "get-child" })
})
