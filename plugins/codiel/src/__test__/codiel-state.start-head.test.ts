import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  fullRun,
  git,
  init,
  latestState,
  passGate,
  passThrough,
  run,
  tmpProject,
  UNTIL_PR
} from "./helpers/codiel-state-fixtures.js"

test("mark-ask は終端の run を拒否し、run を生き返らせない", () => {
  const root = tmpProject()
  // completed(文書だけで終えた run)
  init(root, "closed", {}, ["--intent-only"])
  passThrough(root, "closed", ["intent"])
  run(root, ["close", "--slug", "closed", "--reason", "intent-only"])
  // stopped
  init(root, "stopped")
  run(root, ["start-phase", "intent", "--slug", "stopped"])
  run(root, ["stop", "--slug", "stopped", "--reason", "test"])
  // awaiting_outcome(finalize は passed)
  init(root, "demo")
  fullRun(root, "demo")
  for (const [slug, phase, status] of [
    ["closed", "intent", "completed"],
    ["stopped", "intent", "stopped"],
    ["demo", "finalize", "awaiting_outcome"]
  ]) {
    const r = run(root, ["mark-ask", phase, "--slug", slug])
    expect(r.code, slug).toBe(1)
    expect(r.err, slug).toMatch(/すでに終端状態です/)
    expect(run(root, ["get", "--slug", slug]).out.state.status, slug).toBe(
      status
    )
  }
})

test("start-phase は code 系の 4 フェーズでだけ開始の HEAD を startHead に記録し、開始し直しても書き換えない", () => {
  const root = tmpProject()
  init(root)
  const head0 = git(root, "rev-parse", "HEAD")
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  expect(run(root, ["start-phase", "test-code", "--slug", "demo"]).code).toBe(0)
  git(root, "commit", "-q", "--allow-empty", "-m", "c1")
  // in_progress のフェーズを開始し直しても、起点は動かない
  expect(run(root, ["start-phase", "test-code", "--slug", "demo"]).code).toBe(0)
  let st = latestState(root, "demo")
  expect(st.phases["test-code"].startHead).toBe(head0)
  expect(st.phases["test-code"].startHead).toMatch(/^[0-9a-f]{40}$/)
  for (const ph of ["intent", "design", "test-spec", "dev-plan"])
    expect(st.phases[ph].startHead, ph).toBeUndefined()
  expect(passGate(root, "test-code").code).toBe(0)
  const head1 = git(root, "rev-parse", "HEAD")
  passThrough(root, "demo", ["implement", "test-loop", "intent-sync"])
  passThrough(root, "demo", ["pr", "review", "fix-loop"])
  st = latestState(root, "demo")
  for (const ph of ["implement", "test-loop", "fix-loop"])
    expect(st.phases[ph].startHead, ph).toBe(head1)
  expect(st.phases["intent-sync"].startHead).toBeUndefined()
})

test("start-phase は code 系フェーズで HEAD を読めなければ失敗し、フェーズを開始しない", () => {
  const root = tmpProject()
  init(root)
  passThrough(root, "demo", UNTIL_PR.slice(0, 5))
  fs.rmSync(path.join(root, ".git"), { recursive: true, force: true })
  const r = run(root, ["start-phase", "test-code", "--slug", "demo"])
  expect(r.code).toBe(1)
  expect(r.err).toMatch(/開始の HEAD を読めません/)
  expect(latestState(root, "demo").phases["test-code"].status).toBe("pending")
})
