import { afterAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { RunState } from "../../codiel-state.js"
import {
  findMainRoot,
  findProjectRoot,
  gitToplevel,
  subForPath
} from "../lib.js"

const tmpDirs: string[] = []

afterAll(() => {
  for (const dir of tmpDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // 後始末の失敗はテスト結果に影響させない
    }
  }
})

// /tmp が symlink である環境(macOS 等)で git が返す実体パスと食い違わせない。
function mkTmp(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)))
  tmpDirs.push(dir)
  return dir
}

function mkSub(root: string, ...segments: string[]): string {
  const dir = path.join(root, ...segments)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function gitInit(dir: string): void {
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" })
}

test("findProjectRoot: サブディレクトリから祖先の .codiel を発見できる", () => {
  const root = mkTmp("lib-root-")
  fs.mkdirSync(path.join(root, ".codiel"), { recursive: true })
  const sub = mkSub(root, "a", "b")
  expect(fs.realpathSync(findProjectRoot(sub))).toBe(fs.realpathSync(root))
})

test("findProjectRoot: .codiel が見つからなければ startDir をそのまま返す", () => {
  const root = mkTmp("lib-noroot-")
  const sub = mkSub(root, "a", "b")
  expect(findProjectRoot(sub)).toBe(sub)
})

test("findMainRoot: codiel の worktree の外では findProjectRoot と同じ値を返し、worktree の形のパスでは git 管理外でもメインのルートを返す", () => {
  const root = mkTmp("lib-main-")
  fs.mkdirSync(path.join(root, ".codiel"))
  const src = mkSub(root, "src")
  expect(findMainRoot(src)).toBe(findProjectRoot(src))
  expect(findMainRoot(root)).toBe(root)
  // checkout に .codiel/ があると findProjectRoot は worktree で止まるが、パスの形でメインへ届く
  const wt = mkSub(root, ".codiel", "worktrees", "demo", "step-1")
  fs.mkdirSync(path.join(wt, ".codiel"))
  expect(findProjectRoot(wt)).toBe(wt)
  expect(findMainRoot(wt)).toBe(root)
  expect(findMainRoot(mkSub(wt, "src", "a"))).toBe(root)
  // 最初に現れる .codiel/worktrees/ の前を返す。区切りは / と \ の両方を受ける
  expect(
    findMainRoot(`${root}/.codiel/worktrees/demo/step-1/.codiel/worktrees/x/y`)
  ).toBe(root)
  expect(findMainRoot("C:\\work\\app\\.codiel\\worktrees\\demo\\step-1")).toBe(
    "C:\\work\\app"
  )
  expect(findMainRoot("/.codiel/worktrees/demo/step-1")).toBe("/")
})

function git(cwd: string, args: string[]): void {
  execFileSync(
    "git",
    [
      "-c",
      "user.name=codiel-test",
      "-c",
      "user.email=codiel-test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args
    ],
    { cwd, stdio: "ignore" }
  )
}

// primary の checkout と、`git worktree add` で作った linked worktree L を持つ一時リポジトリ。
// L の中に codiel の worktree を作り、primary の checkout ではなく L を返すことを確かめる。
test("findMainRoot: git の linked worktree に置いた .codiel/worktrees/<slug>/<名前>/ の中から、その linked worktree のルートを返す", () => {
  const primary = mkTmp("lib-main-primary-")
  git(primary, ["init", "-q"])
  fs.writeFileSync(path.join(primary, "README.md"), "")
  git(primary, ["add", "-A"])
  git(primary, ["commit", "-q", "-m", "init"])
  // primary にも .codiel/ を置き、git から primary を引く実装なら取り違えるようにする
  fs.mkdirSync(path.join(primary, ".codiel"))
  const linked = path.join(mkTmp("lib-main-linked-"), "L")
  git(primary, ["worktree", "add", "-q", "-b", "linked", linked])
  fs.mkdirSync(path.join(linked, ".codiel"))
  const wt = path.join(linked, ".codiel", "worktrees", "demo", "step-1")
  git(linked, ["worktree", "add", "-q", "-b", "codiel/demo-try-1-step-1", wt])
  // codiel の worktree の checkout には .codiel/ が無い(findProjectRoot も L を返す)構成と、
  // .codiel/ の一部がある構成の両方で L を返す
  expect(findMainRoot(wt)).toBe(linked)
  fs.mkdirSync(path.join(wt, ".codiel"))
  expect(findMainRoot(wt)).toBe(linked)
  expect(findMainRoot(mkSub(wt, "src"))).toBe(linked)
  // codiel の worktree の外では findProjectRoot と同じ値
  const linkedSrc = mkSub(linked, "src")
  expect(findMainRoot(linkedSrc)).toBe(findProjectRoot(linkedSrc))
  expect(findMainRoot(linkedSrc)).toBe(linked)
})

test("findMainRoot: .codiel を git のルートの下に置いた構成(repo/app/.codiel)では repo/app を返す", () => {
  const repo = mkTmp("lib-main-nested-")
  git(repo, ["init", "-q"])
  const app = mkSub(repo, "app")
  fs.mkdirSync(path.join(app, ".codiel"))
  fs.writeFileSync(path.join(app, "index.ts"), "")
  git(repo, ["add", "-A"])
  git(repo, ["commit", "-q", "-m", "init"])
  const wt = path.join(app, ".codiel", "worktrees", "demo", "step-1")
  git(repo, ["worktree", "add", "-q", "-b", "codiel/demo-try-1-step-1", wt])
  expect(findMainRoot(wt)).toBe(app)
  expect(findMainRoot(path.join(wt, "app"))).toBe(app)
  expect(findMainRoot(mkSub(app, "src"))).toBe(app)
})

test("gitToplevel: PATH が空なら git を起動せず null を返す", () => {
  const repo = mkTmp("lib-nogit-repo-")
  gitInit(repo)
  // PATH が空のとき、ランタイムが既定の PATH で git を探しても、git を起動しない(Bun は起動し得る)
  const saved = process.env.PATH
  process.env.PATH = ""
  try {
    expect(gitToplevel(repo)).toBeNull()
  } finally {
    process.env.PATH = saved
  }
})

test("subForPath: 外したサブの worktree はサブとして選ばず、外していないサブは選ぶ", () => {
  const root = mkTmp("lib-sub-dropped-")
  const sub = (slug: string, dropped?: true) => ({
    slug,
    worktree: `.codiel/worktrees/demo/${slug}`,
    merged: false,
    ...(dropped ? { dropped } : {})
  })
  const state = {
    mode: "workflow",
    subs: [sub("sub-a", true), sub("sub-b")]
  } as unknown as RunState
  const inA = path.join(root, ".codiel/worktrees/demo/sub-a/src/a.ts")
  const inB = path.join(root, ".codiel/worktrees/demo/sub-b/src/b.ts")
  expect(subForPath(state, root, inA)).toBeNull()
  expect(subForPath(state, root, inB)?.slug).toBe("sub-b")
})
