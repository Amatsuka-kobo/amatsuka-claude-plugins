import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, test } from "vitest"
import { gitTreeFingerprint } from "../raguel-records.js"

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0))
    fs.rmSync(r, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "ignore" })
}

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "codiel-tree-"))
  roots.push(root)
  git(root, "init", "-q")
  git(root, "config", "user.email", "t@example.com")
  git(root, "config", "user.name", "t")
  fs.mkdirSync(path.join(root, "src"))
  fs.writeFileSync(path.join(root, "src", "a.ts"), "export const a = 1\n")
  git(root, "add", ".")
  git(root, "commit", "-q", "-m", "init")
  return root
}

const skipCodiel = (rel: string) => rel.startsWith(".codiel/")

test("数えない置き場への名前の変更でも、移動元の削除を数える", () => {
  const root = repo()
  const before = gitTreeFingerprint(root, skipCodiel)
  fs.mkdirSync(path.join(root, ".codiel", "runs"), { recursive: true })
  git(root, "mv", "src/a.ts", ".codiel/runs/a.ts")
  expect(gitTreeFingerprint(root, skipCodiel)).not.toBe(before)
})

test("数えない置き場だけの変更は数えない", () => {
  const root = repo()
  const before = gitTreeFingerprint(root, skipCodiel)
  fs.mkdirSync(path.join(root, ".codiel", "runs"), { recursive: true })
  fs.writeFileSync(path.join(root, ".codiel", "runs", "x.md"), "x\n")
  expect(gitTreeFingerprint(root, skipCodiel)).toBe(before)
})
