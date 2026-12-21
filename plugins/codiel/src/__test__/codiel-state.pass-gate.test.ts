import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  codeRun,
  gateArgs,
  gateRun,
  git,
  init,
  latestState,
  passThrough,
  run,
  tmpProject
} from "./helpers/codiel-state-fixtures.js"

test("pass-gate は、評価の記録を持たないリポジトリで intent を通す", () => {
  const root = gateRun()
  expect(fs.existsSync(path.join(root, ".raguel"))).toBe(false)
  const r = run(root, gateArgs("intent"))
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases.intent.status).toBe("passed")
})

test("pass-gate は、.codiel/config.json が読めなくても通す", () => {
  const root = gateRun()
  fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
  fs.writeFileSync(path.join(root, ".codiel", "config.json"), "{ broken")
  const r = run(root, gateArgs("intent"))
  expect(r.code, r.err).toBe(0)
})

test("pass-gate は in_progress でないフェーズを通さない", () => {
  const root = tmpProject()
  init(root)
  const r = run(root, gateArgs("intent"))
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/in_progress ではありません\(pending\)/)
  expect(latestState(root, "demo").phases.intent.status).toBe("pending")
})

test("pass-gate は、ゲート対象でないフェーズに complete-phase を案内する", () => {
  const root = gateRun()
  const r = run(root, gateArgs("discuss"))
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/complete-phase を使用/)
})

test("pass-gate は通したときの HEAD を passedHead に記録する(文書と code 系のゲート付きフェーズ)", () => {
  const root = codeRun()
  const st = latestState(root, "demo")
  const head = git(root, "rev-parse", "HEAD")
  for (const ph of ["intent", "design", "test-spec", "dev-plan"])
    expect(st.phases[ph].passedHead, ph).toBe(head)
  // ゲートを持たないフェーズは記録しない
  expect(st.phases.discuss.passedHead).toBeUndefined()
  git(root, "commit", "-q", "--allow-empty", "-m", "tests")
  const after = git(root, "rev-parse", "HEAD")
  expect(run(root, gateArgs("test-code")).code).toBe(0)
  expect(latestState(root, "demo").phases["test-code"].passedHead).toBe(after)
})

test("pass-gate は git の管理外では passedHead を記録しない", () => {
  const root = gateRun()
  fs.rmSync(path.join(root, ".git"), { recursive: true, force: true })
  const r = run(root, gateArgs("intent"))
  expect(r.code, r.err).toBe(0)
  expect(r.out.state.phases.intent.status).toBe("passed")
  expect(r.out.state.phases.intent.passedHead).toBeUndefined()
})

test("pass-gate は passThrough で通したフェーズの passedHead を、次のフェーズの連続性の検査に渡す", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", ["intent", "discuss", "design"])
  expect(latestState(root, "demo").phases.design.passedHead).toBe(
    git(root, "rev-parse", "HEAD")
  )
})
