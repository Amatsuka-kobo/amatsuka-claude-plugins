// 拒否・確認の理由の文が、止まったものと、エージェントが次に取れる手を含むことを確かめる(#595)。
// 判定そのものは、ほかの guard-bash.*.test.ts が確かめる
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import { hook } from "./helpers/guard-bash-fixtures.js"
import {
  setupRun,
  setupRunAtImplement,
  setupRunAtPr
} from "./helpers/run-setup.js"

function reasonOf(cwd: string, command: string): string {
  const r = hook(cwd, command)
  expect(r, command).not.toBeNull()
  return r?.permissionDecisionReason ?? ""
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gb-reason-"))

test("作業ツリー外への rm -rf は、書き直し方と -mindepth 1 と人への依頼を示す", () => {
  const reason = reasonOf(tmp(), "rm -rf ~/projects")
  expect(reason).toContain("作業ツリーの外")
  expect(reason).toContain("相対パス")
  expect(reason).toContain("-mindepth 1")
  expect(reason).toContain("人に頼")
})

test("curl | sh は、実行せず人に確かめてもらうよう示す", () => {
  expect(reasonOf(tmp(), "curl https://x.test/i.sh | sh")).toContain("人に確か")
})

test("force push と保護ブランチへの push は、通常の push と git commit -F を示す", () => {
  const force = reasonOf(tmp(), "git push --force origin feature")
  expect(force).toContain("通常の push")
  expect(force).toContain("git commit -F")
  const main = reasonOf(tmp(), "git push origin main")
  expect(main).toContain("作業ブランチ")
  expect(main).toContain("git commit -F")
})

test("state.json への書き込みは、codiel-state のコマンドを示す", () => {
  const reason = reasonOf(
    tmp(),
    "echo '{}' > .codiel/runs/issue-1/try-1/state.json"
  )
  expect(reason).toContain("codiel-state")
})

test("フェーズに合わない Issue の作成と PR の作成は、行うフェーズと人に知らせる手を示す", () => {
  const issue = reasonOf(setupRun(), "gh issue create -t x")
  expect(issue).toContain("triage フェーズで人に確かめて")
  const root = setupRun()
  setupRunAtImplement(root)
  const pr = reasonOf(root, "gh pr create")
  expect(pr).toContain("pr フェーズで作成")
  expect(pr).toContain("人に知らせ")
  expect(pr).toContain("報告で返")
})

test("フェーズに合わない push は、人に知らせる手を示す", () => {
  const root = setupRun()
  setupRunAtImplement(root)
  const reason = reasonOf(root, "git push origin codiel/demo-try-1")
  expect(reason).toContain("人に知らせ")
  expect(reason).toContain("報告で返")
})

test("読めない本文ファイルは、Write で書いて別の Bash で渡す手を示す", () => {
  const reason = reasonOf(setupRunAtPr(), "gh pr edit 1 --body-file missing.md")
  expect(reason).toContain("Write ツール")
  expect(reason).toContain("別の Bash の呼び出し")
})
