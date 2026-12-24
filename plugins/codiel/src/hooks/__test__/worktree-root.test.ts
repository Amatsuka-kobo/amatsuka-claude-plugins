// 別の作業ツリーの run の制限を、記録をリンクで共有する無関係な worktree に当てない(#824)
import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runStateInProcess } from "../../__test__/helpers/state-in-process.js"
import { runTs } from "../../testing/run-ts.js"
import { hook as bash } from "./helpers/guard-bash-fixtures.js"
import {
  cli,
  git,
  INIT_FLAGS,
  SLUG,
  setupRun,
  setupRunAtImplement
} from "./helpers/run-setup.js"

const script = (name: string): string =>
  fileURLToPath(new URL(`../${name}.ts`, import.meta.url))

function call(name: string, cwd: string, input: object = {}): string {
  return runTs(script(name), [], { input: JSON.stringify({ cwd, ...input }) })
}

const write = (name: string, cwd: string, file: string): string =>
  call(name, cwd, {
    tool_name: "Write",
    tool_input: { file_path: path.join(cwd, file) }
  })

const PUSH = "git push -u origin task/other"
const CONFIG = ".codiel/config.json"
const REPORT = `.codiel/runs/${SLUG}/reports/a.md`

const statePath = (root: string): string =>
  path.join(root, ".codiel/runs", SLUG, "state.json")

const readRoot = (root: string): unknown =>
  JSON.parse(fs.readFileSync(statePath(root), "utf8")).worktreeRoot

function patch(root: string, values: object): void {
  const p = statePath(root)
  const st = JSON.parse(fs.readFileSync(p, "utf8"))
  fs.writeFileSync(p, JSON.stringify({ ...st, ...values }))
}

// implement フェーズの run を持つ root と、記録をリンクで共有する worktree を作る
function setup(): { root: string; other: string } {
  const root = setupRun()
  setupRunAtImplement(root)
  const other = `${root}-other`
  git(root, "worktree", "add", "-q", "-b", "task/other", other)
  fs.mkdirSync(path.join(other, ".codiel"))
  fs.symlinkSync(
    path.join(root, ".codiel/runs"),
    path.join(other, ".codiel/runs")
  )
  return { root, other }
}

function expectGuarded(cwd: string): void {
  expect(bash(cwd, PUSH)?.permissionDecision).toBe("deny")
  expect(call("stop-guard", cwd)).toContain('"block"')
  expect(write("guard-write", cwd, CONFIG)).toContain('"deny"')
  expect(write("allow-run-write", cwd, REPORT)).toContain('"allow"')
}

function expectFree(cwd: string): void {
  expect(bash(cwd, PUSH)).toBeNull()
  expect(call("stop-guard", cwd)).toBe("")
  expect(write("guard-write", cwd, CONFIG)).toBe("")
  expect(write("allow-run-write", cwd, REPORT)).toBe("")
}

test("run の作業ツリーには制限を当て、記録を共有する別の worktree には当てない", () => {
  const { root, other } = setup()
  expect(readRoot(root)).toBe(fs.realpathSync(root))
  expectGuarded(root)
  expectFree(other)
})

test("別の worktree からでも、run の作業ツリーを指したコマンドと state.json の編集は止める", () => {
  const { root, other } = setup()
  for (const cmd of [`cd ${root} && ${PUSH}`, `git -C ${root} push origin x`])
    expect(bash(other, cmd)?.permissionDecision).toBe("deny")
  expect(
    write("guard-write", other, `.codiel/runs/${SLUG}/state.json`)
  ).toContain('"deny"')
})

test("別の worktree で run を進めると、制限がその worktree に移る", () => {
  const { root, other } = setup()
  cli(other, ["mark-ask", "implement", "--slug", SLUG])
  // resume は、run のブランチへ切り替える前にも呼ぶので、持ち主を変えない
  cli(other, ["resume", "--slug", SLUG])
  expectGuarded(root)
  cli(other, ["start-phase", "implement", "--slug", SLUG])
  expect(readRoot(root)).toBe(fs.realpathSync(other))
  expectGuarded(other)
  expectFree(root)
  // codiel が作る単位の worktree からは、その手前の作業ツリーの run を見る
  const unit = path.join(other, ".codiel/worktrees", SLUG, "step-1")
  fs.mkdirSync(unit, { recursive: true })
  expect(bash(unit, PUSH)?.permissionDecision).toBe("deny")
})

test("別の作業ツリーの run だと確かめられないときは、制限を当てる", () => {
  const { root, other } = setup()
  // 1.5.3 以前の state
  patch(root, { worktreeRoot: undefined })
  expectGuarded(other)
  // 作業ツリーが消えた、または移動した
  patch(root, { worktreeRoot: `${root}-gone` })
  expectGuarded(other)
  // 記録された場所が、同じ記録を持たない
  const copy = `${root}-copy`
  fs.mkdirSync(path.join(copy, ".codiel/runs"), { recursive: true })
  patch(root, { worktreeRoot: copy })
  expectGuarded(other)
})

test("adjust の途中で止めた run の拒否は、その run の作業ツリーだけに当てる", () => {
  const { root, other } = setup()
  patch(root, { adjustBaseHead: "abc" })
  // 別の worktree から手順どおりに止めても、run の作業ツリーは変わらない(active-run-check.md)
  cli(other, ["wait-clear", "--slug", SLUG])
  cli(other, ["stop", "--slug", SLUG, "--reason", "x"])
  expect(readRoot(root)).toBe(fs.realpathSync(root))
  expect(bash(root, PUSH)?.permissionDecision).toBe("deny")
  expect(bash(other, PUSH)).toBeNull()
  expect(bash(other, `cd ${root} && ${PUSH}`)?.permissionDecision).toBe("deny")
})

test("adjust の間の run も、claim で別の worktree に引き継げる", () => {
  const { root, other } = setup()
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(other, ["claim", "--slug", SLUG])
  expect(bash(other, PUSH)?.permissionDecision).toBe("deny")
  expect(bash(root, PUSH)).toBeNull()
  cli(other, ["stop", "--slug", SLUG, "--reason", "x"])
  const r = runStateInProcess(root, ["claim", "--slug", SLUG])
  expect(r.code).toBe(1)
  expect(r.stderr).toContain("進行中の run ではありません")
})

test(".codiel 全体をリンクで共有するときは、どちらの作業ツリーにも制限を当てる", () => {
  const { root, other } = setup()
  fs.rmSync(path.join(other, ".codiel"), { recursive: true })
  fs.symlinkSync(path.join(root, ".codiel"), path.join(other, ".codiel"))
  cli(other, ["claim", "--slug", SLUG])
  expectGuarded(other)
  expectGuarded(root)
})

test("同時に進められる run の数は、別の作業ツリーの run も数える", () => {
  const { other } = setup()
  const r = runStateInProcess(other, [
    "init",
    "--slug",
    "second",
    ...INIT_FLAGS
  ])
  expect(r.code).toBe(1)
  expect(r.stderr).toContain("別の slug に未完了の run があります")
})
