// bin/gh-utility-run を、sh と PowerShell で、AMATSUKA_JS_RUNTIME の値ごとに実行し、
// ビルドした scripts/ が node と同じ出力を返すことを確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。

import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gh-utility-runtime-"))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const plain = path.join(tmp, "plain")
const repo = path.join(tmp, "repo")
fs.mkdirSync(plain)
fs.mkdirSync(repo)
execFileSync("git", ["init", "-q"], { cwd: repo })
execFileSync(
  "git",
  ["remote", "add", "origin", "https://github.com/octo/demo.git"],
  { cwd: repo }
)

/** 実際に起動でき、終了コード0を返すかで、その実行ファイルが使えるかを決める(壊れたシムを除く) */
function hasCommand(name: string, args: string[]): boolean {
  const r = spawnSync(name, args, { stdio: "ignore" })
  return r.error === undefined && r.status === 0
}

const runtimes = ["node", "bun", "deno"].filter((r) =>
  hasCommand(r, ["--version"])
)
const launcher = path.join(pluginRoot, "bin", "gh-utility-run")
const ps1 = `${launcher}.ps1`
const shells = [
  {
    name: "sh",
    run: (script: string, dir: string, env: NodeJS.ProcessEnv) =>
      spawnSync("sh", [launcher, script, dir], { env, encoding: "utf8" })
  },
  {
    name: "pwsh",
    run: (script: string, dir: string, env: NodeJS.ProcessEnv) =>
      spawnSync(
        "pwsh",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          `& '${ps1}' ${script} '${dir}'; exit $LASTEXITCODE`
        ],
        { env, encoding: "utf8" }
      )
  }
].filter((s) =>
  hasCommand(
    s.name,
    s.name === "sh" ? ["-c", "exit 0"] : ["-NoProfile", "-Command", "exit 0"]
  )
)

const envWith = (runtime: string | undefined): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (runtime === undefined) delete env.AMATSUKA_JS_RUNTIME
  else env.AMATSUKA_JS_RUNTIME = runtime
  return env
}

const cases = shells.flatMap((shell) =>
  runtimes.map((runtime) => ({
    shell,
    runtime,
    label: `${shell.name} ${runtime}`
  }))
)

describe("gh-utility-run で、選んだ実行環境のスクリプトが動く", () => {
  test.each(
    cases
  )("$label: check-issue-env.mjs は git リポジトリの事実を返す", ({
    shell,
    runtime
  }) => {
    const r = shell.run("check-issue-env.mjs", repo, envWith(runtime))
    expect(r.status, String(r.stderr)).toBe(0)
    const out = JSON.parse(String(r.stdout))
    expect(out).toMatchObject({
      isGitRepo: true,
      remoteHost: "github.com",
      repoSlug: "octo/demo"
    })
  }, 40_000)

  test.each(
    shells
  )("$name: 未設定なら node で動き、git 管理外では isGitRepo: false を返す", (shell) => {
    const r = shell.run("check-issue-env.mjs", plain, envWith(undefined))
    expect(r.status, String(r.stderr)).toBe(0)
    expect(JSON.parse(String(r.stdout)).isGitRepo).toBe(false)
  }, 40_000)

  test.each(
    shells
  )("$name: 不正な値は理由を出して終了コード1になる", (shell) => {
    const r = shell.run("check-issue-env.mjs", plain, envWith("python"))
    expect(r.status).toBe(1)
    expect(String(r.stderr)).toContain(
      "AMATSUKA_JS_RUNTIME must be node, bun or deno"
    )
  }, 40_000)
})

// PATH に絶対パスの要素が残らないとき、node は git・gh を起動しない。bun も同じにするため、
// スクリプトが PATH を自分で絞る。ランチャーを通さず、ビルドした出力を実行環境で直接起動する
describe("PATH が空のとき git と gh を起動しない", () => {
  const script = path.join(pluginRoot, "scripts", "check-issue-env.mjs")
  test.each(
    runtimes
  )("%s: git リポジトリでも isGitRepo: false・gh 未導入として返す", (runtime) => {
    const exe = spawnSync(runtime, ["--version"], { encoding: "utf8" })
    expect(exe.status).toBe(0)
    const which = (
      spawnSync("sh", ["-c", `command -v ${runtime}`], { encoding: "utf8" })
        .stdout ?? ""
    ).trim()
    const args =
      runtime === "deno"
        ? ["run", "-A", "--no-config", script, repo]
        : runtime === "bun"
          ? ["--config=/dev/null", "--no-env-file", script, repo]
          : [script, repo]
    const r = spawnSync(which, args, {
      env: { ...process.env, PATH: "" },
      encoding: "utf8"
    })
    expect(r.status, String(r.stderr)).toBe(0)
    expect(JSON.parse(String(r.stdout))).toMatchObject({
      isGitRepo: false,
      ghInstalled: false
    })
  }, 40_000)
})
