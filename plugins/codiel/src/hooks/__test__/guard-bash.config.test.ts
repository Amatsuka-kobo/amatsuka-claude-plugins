import { expect, test } from "bun:test"
import { hook } from "./helpers/guard-bash-fixtures.js"
import { patchState } from "./helpers/guard-write-fixtures.js"
import { newProject, setupRun } from "./helpers/run-setup.js"

// --- .codiel/config.json の保護(testsDir と runsDir を書き換えて、テストの保護を外すのを防ぐ) ---

// 書き込みの形(リダイレクトは 7 通り)
const WRITE_FORMS = [
  (p: string) => `echo x > ${p}`,
  (p: string) => `echo x >> ${p}`,
  (p: string) => `echo x >${p}`,
  (p: string) => `echo x >| ${p}`,
  (p: string) => `echo x >|${p}`,
  (p: string) => `echo x >&${p}`,
  (p: string) => `echo x &>${p}`,
  (p: string) => `echo x | tee -a ${p}`,
  (p: string) => `sed -i 's/a/b/' ${p}`,
  (p: string) => `cp /tmp/x ${p}`,
  (p: string) => `mv /tmp/x ${p}`,
  (p: string) => `rm -f ${p}`,
  (p: string) => `dd if=/tmp/x of=${p}`,
  (p: string) => `install -m 644 /tmp/x ${p}`
]

test("run が active の間、config.json への書き込みの各形は deny になる", () => {
  const root = setupRun()
  for (const form of WRITE_FORMS) {
    const r = hook(root, form(".codiel/config.json"))
    expect(r?.permissionDecision, form(".codiel/config.json")).toBe("deny")
    expect(r?.permissionDecisionReason).toContain("testsDir と runsDir")
  }
  // worktree の中の写しも止める
  const copy = ".codiel/worktrees/demo/s1/.codiel/config.json"
  expect(hook(root, `echo x > ${copy}`)?.permissionDecision).toBe("deny")
})

test("run が awaiting_human の間も、config.json への書き込みの各形は deny になる", () => {
  const root = setupRun()
  patchState(root, (s) => {
    s.status = "awaiting_human"
  })
  for (const form of WRITE_FORMS)
    expect(
      hook(root, form(".codiel/config.json"))?.permissionDecision,
      form(".codiel/config.json")
    ).toBe("deny")
})

test("config.json を書き換える複合コマンドと、.codiel ごとの rm・cp は deny になる", () => {
  const root = setupRun()
  for (const cmd of [
    `jq '.testsDir = "x"' .codiel/config.json > /tmp/c.json && mv /tmp/c.json .codiel/config.json`,
    "cp /tmp/loose/config.json .codiel",
    "rm -rf .codiel"
  ])
    expect(hook(root, cmd)?.permissionDecision, cmd).toBe("deny")
})

test("閉じていないクォートが残っても、config.json への書き込みは deny になる", () => {
  const root = setupRun()
  const unclosedQuote = ["python3<<'EOF'", "it's done", "EOF"].join("\n")
  const r = hook(
    root,
    [unclosedQuote, "echo x > .codiel/config.json"].join("\n")
  )
  expect(r?.permissionDecision).toBe("deny")
})

test("run の間でも、config.json を読むだけのコマンドと別のパスへの書き込みは通す", () => {
  const root = setupRun()
  for (const cmd of [
    "cat .codiel/config.json",
    "tee out.log < .codiel/config.json",
    "echo x > config.json.bak",
    "mv a.txt .",
    "rm -rf build"
  ])
    expect(hook(root, cmd), cmd).toBe(null)
})

test("run が無いとき、config.json への書き込みは通す", () => {
  const root = newProject()
  for (const form of WRITE_FORMS)
    expect(hook(root, form(".codiel/config.json"))).toBe(null)
})
