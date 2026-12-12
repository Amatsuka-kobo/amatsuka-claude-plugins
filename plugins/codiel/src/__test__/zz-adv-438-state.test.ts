import fs from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import {
  git,
  init,
  latestState,
  passThrough,
  run,
  tmpProject,
  UNTIL_FINALIZE
} from "./helpers/codiel-state-fixtures.js"

const OUT = "/tmp/claude-1000/s/416085581533/scratchpad/state-probe.txt"
const log = (s: string) => fs.appendFileSync(OUT, `${s}\n`)

function base(): string {
  const root = tmpProject()
  fs.writeFileSync(path.join(root, ".gitignore"), ".raguel/\n.codiel/\n")
  git(root, "add", ".gitignore")
  git(root, "commit", "-q", "-m", "ignore")
  return root
}

// slug の run を triage まで通し、adjust に入って止める
function stoppedAdjust(root: string, slug: string, intent?: string) {
  git(root, "switch", "-q", "main")
  expect(init(root, slug, intent ? { intent } : {}).code).toBe(0)
  git(root, "switch", "-q", "-c", `codiel/${slug}`)
  passThrough(root, slug, UNTIL_FINALIZE)
  expect(run(root, ["adjust-start", "--slug", slug]).code).toBe(0)
  expect(run(root, ["stop", "--slug", slug, "--reason", "user"]).code).toBe(0)
}

test("2つの止めた adjust の run は互いの reopen を拒み、抜けられない", () => {
  const root = base()
  try { git(root, "branch", "-m", "main") } catch {}
  stoppedAdjust(root, "demo")
  // 修正前のコード(1.3.0)は demo があっても other の init を通した。その状態を、demo の state を一時的に退けて作る
  const runs = path.join(root, ".codiel/runs")
  fs.renameSync(path.join(runs, "demo"), path.join(root, "demo.bak"))
  stoppedAdjust(root, "other", "docs/intents/2026-09-27-other.md")
  fs.renameSync(path.join(root, "demo.bak"), path.join(runs, "demo"))
  for (const sl of ["demo", "other"]) { const x = latestState(root, sl); log(`${sl}: status=${x.status} base=${x.adjustBaseHead} branch=${x.branch} runId=${x.runId}`) }
  log(JSON.stringify(run(root, ["get", "--active"]).out ?? ""))
  git(root, "switch", "-q", "codiel/demo")
  const a = run(root, ["reopen", "--slug", "demo", "--to", "adjust"])
  const a2 = run(root, ["reopen", "--slug", "demo", "--to", "intent", "--human-approved"])
  git(root, "switch", "-q", "codiel/other")
  const b = run(root, ["reopen", "--slug", "other", "--to", "adjust"])
  const b2 = run(root, ["reopen", "--slug", "other", "--to", "intent", "--human-approved"])
  const s = run(root, ["stop", "--slug", "other", "--reason", "x"])
  log(`deadlock: a=${a.code} ${a.err}\n a2=${a2.code} ${a2.err}\n b=${b.code} ${b.err}\n b2=${b2.code} ${b2.err}\n stop=${s.code} ${s.err}`)
  expect(a.code).toBe(1)
  expect(b.code).toBe(1)
})

test("run ブランチを消した止めた adjust の run から抜けられるか", () => {
  const root = base()
  try { git(root, "branch", "-m", "main") } catch {}
  stoppedAdjust(root, "demo")
  const baseHead = latestState(root, "demo").adjustBaseHead
  git(root, "switch", "-q", "main")
  git(root, "branch", "-D", "codiel/demo")
  const r1 = run(root, ["reopen", "--slug", "demo", "--to", "adjust"])
  git(root, "switch", "-q", "-c", "codiel/demo", baseHead)
  const r2 = run(root, ["reopen", "--slug", "demo", "--to", "adjust"])
  log(`branch-deleted: r1=${r1.code} ${r1.err}\n r2=${r2.code} ${r2.err}`)
})

test("止めた adjust の run と PR 待ちの run", () => {
  const root = base()
  try { git(root, "branch", "-m", "main") } catch {}
  stoppedAdjust(root, "demo")
  // other を awaiting_outcome に見せる(state を書き換え)
  const runs = path.join(root, ".codiel/runs")
  fs.renameSync(path.join(runs, "demo"), path.join(root, "demo.bak"))
  stoppedAdjust(root, "other", "docs/intents/2026-09-27-other.md")
  const sp = path.join(runs, "other/state.json")
  const st = JSON.parse(fs.readFileSync(sp, "utf8"))
  st.status = "awaiting_outcome"
  delete st.adjustBaseHead
  fs.writeFileSync(sp, JSON.stringify(st))
  fs.renameSync(path.join(root, "demo.bak"), path.join(runs, "demo"))
  git(root, "switch", "-q", "codiel/demo")
  const a = run(root, ["reopen", "--slug", "demo", "--to", "adjust"])
  log(`awaiting_outcome: a=${a.code} ${a.err}`)
})
