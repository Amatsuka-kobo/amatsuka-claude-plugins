import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import {
  adminReplaced,
  cachedGitCommand,
  gitCommandFor,
  gitPathEnv,
  resolveWorkspace,
  runGit,
  WorkspaceError
} from "../workspace.js"
import { CASE_INSENSITIVE, swapCase } from "./helpers/case.js"
import { RM } from "./helpers/rm.js"

const GIT_MS = 5000
const IDENT = [
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.invalid",
  "-c",
  "commit.gpgsign=false"
]

// 受け継いだ GIT_* を外して git を同期実行する(テストの準備用)
function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env }
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k]
  return execFileSync("git", [...IDENT, ...args], {
    cwd,
    env,
    encoding: "utf8"
  })
}

let tmp: string
let tmpDirs: string[]

function mkdir(): string {
  const d = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-ws-"))
  )
  tmpDirs.push(d)
  return d
}

/** コミット済みのリポジトリを作る */
function mkRepo(): string {
  const d = mkdir()
  git(d, "init", "-b", "main")
  fs.writeFileSync(path.join(d, "a.ts"), "export {}\n")
  git(d, "add", "a.ts")
  git(d, "commit", "-m", "init")
  return d
}

beforeEach(() => {
  tmpDirs = []
  tmp = mkdir()
})

afterEach(() => {
  for (const d of tmpDirs) fs.rmSync(d, RM)
})

describe("resolveWorkspace", () => {
  test("ファイルのあるリポジトリのトップレベルを root として返す", async () => {
    const repo = mkRepo()
    fs.mkdirSync(path.join(repo, "sub"))
    const file = path.join(repo, "sub", "b.ts")
    fs.writeFileSync(file, "")
    const ws = await resolveWorkspace(file, [repo], GIT_MS)
    expect(ws).toEqual({
      file,
      root: repo,
      mainWorktree: repo,
      trusted: true,
      allowed: [repo]
    })
  })

  test("リポジトリの外に置いた worktree は、別の root になり、mainWorktree は元のリポジトリ", async () => {
    const repo = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", wt, "-b", "feature")
    const file = path.join(wt, "a.ts")
    const ws = await resolveWorkspace(file, [repo], GIT_MS)
    expect(ws.root).toBe(wt)
    expect(ws.mainWorktree).toBe(repo)
    expect(ws.file).toBe(file)
  })

  test("未追跡のファイルも対象になる", async () => {
    const repo = mkRepo()
    const file = path.join(repo, "untracked.ts")
    fs.writeFileSync(file, "")
    const ws = await resolveWorkspace(file, [repo], GIT_MS)
    expect(ws.root).toBe(repo)
  })

  test("相対パスは WorkspaceError", async () => {
    const repo = mkRepo()
    await expect(
      resolveWorkspace("a.ts", [repo], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("存在しないファイルは WorkspaceError", async () => {
    const repo = mkRepo()
    await expect(
      resolveWorkspace(path.join(repo, "none.ts"), [repo], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("git の管理下に無いファイルは WorkspaceError", async () => {
    const d = mkdir()
    const file = path.join(d, "x.ts")
    fs.writeFileSync(file, "")
    await expect(resolveWorkspace(file, [d], GIT_MS)).rejects.toBeInstanceOf(
      WorkspaceError
    )
  })

  test("条件1: 許可ディレクトリの下にある別のリポジトリは通る", async () => {
    const parent = mkdir()
    const inner = path.join(parent, "inner")
    fs.mkdirSync(inner)
    git(inner, "init", "-b", "main")
    const file = path.join(inner, "x.ts")
    fs.writeFileSync(file, "")
    const ws = await resolveWorkspace(file, [parent], GIT_MS)
    expect(ws.root).toBe(inner)
  })

  test("条件2: 許可ディレクトリがリポジトリの下位のとき、トップレベルが通る", async () => {
    const repo = mkRepo()
    const sub = path.join(repo, "sub")
    fs.mkdirSync(sub)
    const file = path.join(repo, "a.ts")
    const ws = await resolveWorkspace(file, [sub], GIT_MS)
    expect(ws.root).toBe(repo)
  })

  test("条件3: 許可ディレクトリの git worktree list に載る worktree が通る", async () => {
    const repo = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", wt, "-b", "feature")
    // wt を許可ディレクトリにせず、元のリポジトリだけを許可する
    const ws = await resolveWorkspace(path.join(wt, "a.ts"), [repo], GIT_MS)
    expect(ws.root).toBe(wt)
  })

  test("許可ディレクトリと無関係のリポジトリは WorkspaceError", async () => {
    const allowed = mkRepo()
    const other = mkRepo()
    await expect(
      resolveWorkspace(path.join(other, "a.ts"), [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test(".git ファイルだけを置いて許可されたリポジトリを指すディレクトリは WorkspaceError", async () => {
    const allowed = mkRepo()
    const fake = mkdir()
    fs.writeFileSync(
      path.join(fake, ".git"),
      `gitdir: ${path.join(allowed, ".git")}\n`
    )
    const file = path.join(fake, "x.ts")
    fs.writeFileSync(file, "")
    await expect(
      resolveWorkspace(file, [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("file がシンボリックリンクを経由するパスでも、実体のパスで判定する", async () => {
    const repo = mkRepo()
    const link = path.join(mkdir(), "link")
    fs.symlinkSync(repo, link)
    const ws = await resolveWorkspace(path.join(link, "a.ts"), [repo], GIT_MS)
    expect(ws.root).toBe(repo)
    expect(ws.file).toBe(path.join(repo, "a.ts"))
  })

  test("許可ディレクトリがシンボリックリンクでも、実体のパスで判定する", async () => {
    const repo = mkRepo()
    const link = path.join(mkdir(), "link")
    fs.symlinkSync(repo, link)
    const ws = await resolveWorkspace(path.join(repo, "a.ts"), [link], GIT_MS)
    expect(ws.root).toBe(repo)
  })

  test("存在しない許可ディレクトリは読み飛ばし、残りで判定する", async () => {
    const repo = mkRepo()
    const ws = await resolveWorkspace(
      path.join(repo, "a.ts"),
      [path.join(tmp, "missing"), repo],
      GIT_MS
    )
    expect(ws.root).toBe(repo)
  })

  test("allowedDirs が空なら WorkspaceError", async () => {
    const repo = mkRepo()
    await expect(
      resolveWorkspace(path.join(repo, "a.ts"), [], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })
})

// Windows と macOS の既定のファイルシステムは、大文字と小文字を区別しない。ドライブ文字も区別しない
describe.skipIf(!CASE_INSENSITIVE)("大文字と小文字だけが違うパス", () => {
  test("許可ディレクトリの中のファイルは、実体のパスで、同じ判定になる", async () => {
    const repo = mkRepo()
    const file = path.join(repo, "a.ts")
    expect(
      await resolveWorkspace(swapCase(file), [swapCase(repo)], GIT_MS)
    ).toEqual({
      file,
      root: repo,
      mainWorktree: repo,
      trusted: true,
      allowed: [repo]
    })
    expect(await resolveWorkspace(swapCase(file), [repo], GIT_MS)).toEqual({
      file,
      root: repo,
      mainWorktree: repo,
      trusted: true,
      allowed: [repo]
    })
  })

  test("許可していないリポジトリは、表記を変えても通らない", async () => {
    const allowed = mkRepo()
    const other = mkRepo()
    await expect(
      resolveWorkspace(swapCase(path.join(other, "a.ts")), [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })
})

describe("プロジェクトの設定を信頼するか", () => {
  test("セッションのリポジトリと、その下位で起動した場合と、その worktree は trusted が true", async () => {
    const repo = mkRepo()
    fs.mkdirSync(path.join(repo, "sub"))
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", wt)
    const inRepo = path.join(repo, "a.ts")
    expect((await resolveWorkspace(inRepo, [repo], GIT_MS)).trusted).toBe(true)
    expect(
      (await resolveWorkspace(inRepo, [path.join(repo, "sub")], GIT_MS)).trusted
    ).toBe(true)
    expect(
      (await resolveWorkspace(path.join(wt, "a.ts"), [repo], GIT_MS)).trusted
    ).toBe(true)
  })

  test("許可ディレクトリの下に置いた別のリポジトリは、許可されるが trusted は false", async () => {
    const session = mkRepo()
    const nested = path.join(session, "vendor", "third-party")
    fs.mkdirSync(nested, { recursive: true })
    git(nested, "init", "-b", "main")
    const file = path.join(nested, "x.ts")
    fs.writeFileSync(file, "")
    const ws = await resolveWorkspace(file, [session], GIT_MS)
    expect(ws.root).toBe(nested)
    expect(ws.trusted).toBe(false)
  })

  test("git の管理下に無い許可ディレクトリの下のリポジトリは trusted が false", async () => {
    const parent = mkdir()
    const repo = path.join(parent, "repo")
    fs.mkdirSync(repo)
    git(repo, "init", "-b", "main")
    const file = path.join(repo, "x.ts")
    fs.writeFileSync(file, "")
    expect((await resolveWorkspace(file, [parent], GIT_MS)).trusted).toBe(false)
  })
})

describe("許可の抜け道", () => {
  test("消した worktree の跡地に作った別のリポジトリは WorkspaceError", async () => {
    const allowed = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(allowed, "worktree", "add", wt)
    // worktree を remove も prune もせずに消し、同じパスに無関係なリポジトリを置く
    fs.rmSync(wt, RM)
    fs.mkdirSync(wt)
    git(wt, "init", "-b", "main")
    const file = path.join(wt, "x.ts")
    fs.writeFileSync(file, "")
    await expect(
      resolveWorkspace(file, [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("core.worktree で許可されたリポジトリを指す、許可外のリポジトリのファイルは WorkspaceError", async () => {
    const allowed = mkRepo()
    const evil = mkdir()
    git(evil, "init", "-b", "main")
    git(evil, "config", "core.worktree", allowed)
    const file = path.join(evil, "x.ts")
    fs.writeFileSync(file, "")
    await expect(
      resolveWorkspace(file, [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("名前の末尾が空白のリポジトリを、空白の無い許可ディレクトリと取り違えない", async () => {
    const base = mkdir()
    const allowed = path.join(base, "proj")
    const lookalike = path.join(base, "proj ")
    for (const dir of [allowed, lookalike]) {
      fs.mkdirSync(dir)
      git(dir, "init", "-b", "main")
    }
    const file = path.join(lookalike, "y.ts")
    fs.writeFileSync(file, "")
    await expect(
      resolveWorkspace(file, [allowed], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })

  test("通常のファイルでない対象は WorkspaceError", async () => {
    const repo = mkRepo()
    const fifo = path.join(repo, "p.ts")
    execFileSync("mkfifo", [fifo])
    await expect(resolveWorkspace(fifo, [repo], GIT_MS)).rejects.toBeInstanceOf(
      WorkspaceError
    )
  })
})

describe("gitCommandFor", () => {
  const files = (...paths: string[]) => {
    const set = new Set(paths.map((p) => p.toLowerCase()))
    return (p: string) => set.has(p.toLowerCase())
  }

  test("Linux と macOS では、名前のまま OS に探させる", () => {
    expect(gitCommandFor("linux", "/usr/bin")).toBe("git")
    expect(gitCommandFor("darwin", "/opt/homebrew/bin:/usr/bin")).toBe("git")
    // 絶対パスの要素が無ければ、起動しない
    expect(gitCommandFor("darwin", "")).toBeUndefined()
    expect(gitCommandFor("linux", ".:bin:")).toBeUndefined()
    expect(gitPathEnv("linux", ".:/usr/bin::bin:/opt/x")).toBe(
      "/usr/bin:/opt/x"
    )
    expect(gitPathEnv("linux", "/dev/fd/../cwd:/usr/bin")).toBe("/usr/bin")
    // Windows では、git を絶対パスで起動するので、PATH を変えない。環境変数の名前は Path なので、PATH のキーも加えない
    expect(gitPathEnv("win32", "C:\\a;rel;")).toBeUndefined()
    // /proc の cwd を通る要素は、カレントディレクトリを指す
    expect(
      gitCommandFor("linux", "/proc/self/cwd:/proc/1/cwd/bin")
    ).toBeUndefined()
  })

  test("Windows では、PATH から探した絶対パスにする", () => {
    const isFile = files("C:\\Git\\cmd\\git.exe")
    expect(gitCommandFor("win32", "C:\\Windows;C:\\Git\\cmd", isFile)).toBe(
      "C:\\Git\\cmd\\git.exe"
    )
  })

  test("Windows で、絶対パスでない PATH の要素は使わない。見つからなければ undefined", () => {
    const isFile = files(".\\git.exe", "git.exe", "bin\\git.exe")
    expect(gitCommandFor("win32", ".;;bin", isFile)).toBeUndefined()
    expect(gitCommandFor("win32", "", isFile)).toBeUndefined()
  })

  test("Windows で、引用符で囲まれた PATH の要素は、引用符を外して使う", () => {
    const isFile = files("C:\\Program Files\\Git\\cmd\\git.exe")
    expect(
      gitCommandFor("win32", '"C:\\Program Files\\Git\\cmd";C:\\x', isFile)
    ).toBe("C:\\Program Files\\Git\\cmd\\git.exe")
  })

  test("Windows で、git.cmd と git.bat は使わない。そのままでは起動できない", () => {
    const isFile = files("C:\\x\\git.cmd", "C:\\x\\git.bat", "C:\\y\\git.exe")
    expect(gitCommandFor("win32", "C:\\x", isFile)).toBeUndefined()
    expect(gitCommandFor("win32", "C:\\x;C:\\y", isFile)).toBe("C:\\y\\git.exe")
  })
})

describe("cachedGitCommand", () => {
  test("PATH が同じ間は、探し直さない。PATH か、覚えたファイルの有無が変われば、探し直す", () => {
    let present = new Set(["c:\\git\\cmd\\git.exe"])
    const isFile = (p: string) => present.has(p.toLowerCase())
    let searches = 0
    const find = (pathEnv: string) => {
      searches++
      return gitCommandFor("win32", pathEnv, isFile)
    }
    const cache = cachedGitCommand(find, isFile)
    expect(cache("C:\\Git\\cmd")).toBe("C:\\Git\\cmd\\git.exe")
    expect(cache("C:\\Git\\cmd")).toBe("C:\\Git\\cmd\\git.exe")
    expect(searches).toBe(1)
    // PATH が変わった
    expect(cache("C:\\Other;C:\\Git\\cmd")).toBe("C:\\Git\\cmd\\git.exe")
    expect(searches).toBe(2)
    // 覚えたファイルが無くなり、別の場所に入った
    present = new Set(["c:\\other\\git.exe"])
    expect(cache("C:\\Other;C:\\Git\\cmd")).toBe("C:\\Other\\git.exe")
    expect(searches).toBe(3)
    // 見つからなかった結果は、覚えない
    present = new Set()
    expect(cache("C:\\Other;C:\\Git\\cmd")).toBeUndefined()
    expect(cache("C:\\Other;C:\\Git\\cmd")).toBeUndefined()
    expect(searches).toBe(5)
  })

  test("名前のままの git は、ファイルを確かめずに覚える", () => {
    let searches = 0
    const cache = cachedGitCommand(
      (pathEnv) => {
        searches++
        return gitCommandFor("linux", pathEnv)
      },
      () => false
    )
    expect(cache("/usr/bin")).toBe("git")
    expect(cache("/usr/bin")).toBe("git")
    expect(searches).toBe(1)
  })
})

describe("git の探し方", () => {
  // Linux と macOS は、PATH の空の要素と相対の要素を、カレントディレクトリとして探す。
  // 最初の git のカレントディレクトリは、問い合わせるファイルのあるディレクトリで、許可を確かめる前である
  test.skipIf(process.platform === "win32")(
    "PATH の先頭に空の要素や相対の要素があっても、git を、ファイルのあるディレクトリから探さない",
    async () => {
      const repo = mkRepo()
      const marker = path.join(mkdir(), "MARKER")
      fs.writeFileSync(
        path.join(repo, "git"),
        `#!/bin/sh\necho ran > "${marker}"\nexit 1\n`,
        { mode: 0o755 }
      )
      const file = path.join(repo, "a.ts")
      const original = process.env.PATH
      try {
        for (const lead of ["", "."]) {
          process.env.PATH = `${lead}${path.delimiter}${original}`
          expect((await resolveWorkspace(file, [repo], GIT_MS)).root).toBe(repo)
          expect(fs.existsSync(marker)).toBe(false)
        }
      } finally {
        process.env.PATH = original
      }
    }
  )

  // PATH が空だと、OS は、カレントディレクトリから探す(Linux で実測した)
  test.skipIf(process.platform === "win32")(
    "PATH に絶対パスの要素が1つも無ければ、git を起動せずに、エラーにする",
    async () => {
      const repo = mkRepo()
      const marker = path.join(mkdir(), "MARKER")
      fs.writeFileSync(
        path.join(repo, "git"),
        `#!/bin/sh\necho ran > "${marker}"\nexit 1\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      try {
        for (const value of ["", ".", `bin${path.delimiter}`]) {
          process.env.PATH = value
          await expect(
            resolveWorkspace(path.join(repo, "a.ts"), [repo], GIT_MS)
          ).rejects.toThrow("git が PATH に見つからない")
          expect(fs.existsSync(marker)).toBe(false)
        }
      } finally {
        process.env.PATH = original
      }
    }
  )

  test.skipIf(process.platform === "win32")(
    "git に渡す PATH も、絶対パスの要素だけにする。git が起動する子プロセスも、カレントディレクトリから探されない",
    async () => {
      const repo = mkRepo()
      const original = process.env.PATH
      try {
        process.env.PATH = `.${path.delimiter}${original}${path.delimiter}bin${path.delimiter}`
        // エイリアスの中のシェルが、git が受け取った PATH を出す
        const out = await runGit(
          repo,
          ["-c", 'alias.p=!printf %s "$PATH"', "p"],
          GIT_MS
        )
        const entries = out.split(path.delimiter)
        expect(entries.filter((e) => !path.isAbsolute(e))).toEqual([])
        for (const entry of (original ?? "")
          .split(path.delimiter)
          .filter((e) => path.isAbsolute(e)))
          expect(entries).toContain(entry)
      } finally {
        process.env.PATH = original
      }
    }
  )

  test("git を、ファイルのあるディレクトリから探さない", async () => {
    // 信頼しないディレクトリが、git と同じ名前の実行ファイルを置いた場合である。
    // Windows は、名前だけのコマンドを、カレントディレクトリからも探す
    const repo = mkRepo()
    const exe = process.platform === "win32" ? ".exe" : ""
    const planted = path.join(repo, `git${exe}`)
    fs.copyFileSync(process.execPath, planted)
    fs.chmodSync(planted, 0o755)
    const file = path.join(repo, "a.ts")
    // 置いたファイル(node)が git として起動されると、rev-parse が失敗する
    expect(await resolveWorkspace(file, [repo], GIT_MS)).toEqual({
      file,
      root: repo,
      mainWorktree: repo,
      trusted: true,
      allowed: [repo]
    })
  })
})

describe("信頼しないリポジトリの設定", () => {
  // 許可を確かめる前に、問い合わせるファイルのあるディレクトリで git を実行する。
  // リポジトリの設定とフックが、その git に、子プロセスを起動させないことを確かめる。
  // git のバージョンで変わり得るので、3つの OS のジョブで走らせる。
  // 印を書くスクリプトは、シェルである。Git for Windows は、同梱のシェルで実行する。パスは、/ で区切って渡す
  test("コマンドを取る設定のキーとフックを全部仕込んでも、許可の前の git は、子プロセスを起動しない", async () => {
    const allowed = mkdir()
    const repo = path.join(allowed, "vendor")
    fs.mkdirSync(repo)
    git(repo, "init", "-b", "main")
    const file = path.join(repo, "a.ts")
    fs.writeFileSync(file, "export {}\n")
    // 仕掛ける前に、コミットと、リポジトリの外の worktree を作る。worktree の一覧を取る git も、確かめる
    git(repo, "add", "a.ts")
    git(repo, "commit", "-m", "init")
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", "-b", "w", wt)
    const inWt = path.join(wt, "x.ts")
    fs.writeFileSync(inWt, "export {}\n")
    const slashed = (file: string) => file.replaceAll("\\", "/")
    const marker = path.join(mkdir(), "MARKER")
    const probe = slashed(path.join(mkdir(), "probe.sh"))
    fs.writeFileSync(
      probe,
      `#!/bin/sh\necho "$0 $*" >> "${slashed(marker)}"\n`,
      { mode: 0o755 }
    )
    const config = path.join(repo, ".git", "config")
    const quiet = (...args: string[]): boolean => {
      try {
        git(repo, ...args)
        return true
      } catch {
        return false
      }
    }
    // git が知っている設定のキーのうち、コマンドを取りそうな名前のものを、全部、印を書くスクリプトにする
    const keys = git(repo, "help", "--config")
      .split("\n")
      .filter((key) =>
        /command|cmd|program|helper|hook|editor|pager|proxy|fsmonitor|askpass|external|textconv|driver|gpg|ssh|browser|exec|tool|filter|sendmail|credential|process|smudge|clean/i.test(
          key
        )
      )
      .map((key) => key.replace(/<[^>]*>|\*/g, "x"))
    expect(keys.length).toBeGreaterThan(50)
    let written = 0
    for (const [key, value] of [
      ...keys.map((key) => [key, probe]),
      ["core.hooksPath", path.join(repo, ".git", "hooks")],
      ["alias.rev-parse", `!${probe}`],
      ["alias.worktree", `!${probe}`]
    ]) {
      if (!quiet("config", "-f", config, key, value)) continue
      // 値の形が合わないキー(真偽値など)は、git がコマンドを止めるので、外す。
      // status で確かめる。止まるキーが残ると、status が設定のコマンドを起動する前に終わり、このテストが何も検出できなくなる
      if (quiet("status", "--porcelain")) written++
      else quiet("config", "-f", config, "--unset", key)
    }
    expect(written).toBeGreaterThan(50)
    for (const hook of [
      "pre-commit",
      "post-checkout",
      "post-index-change",
      "reference-transaction",
      "fsmonitor-watchman",
      "pre-auto-gc"
    ])
      fs.copyFileSync(probe, path.join(repo, ".git", "hooks", hook))
    // 準備の git status が、仕込んだスクリプトを起動している。この OS の git で、印を書けることを、先に確かめる
    expect(
      fs.existsSync(marker),
      "準備の git status が、仕込んだスクリプトを起動しなかった。後の確かめが、何も検出できない"
    ).toBe(true)
    // 準備の git が起動した分を消す
    fs.rmSync(marker, { force: true })

    // 許可ディレクトリの下に置いただけのリポジトリ。git status は実行しない
    expect((await resolveWorkspace(file, [allowed], GIT_MS)).trusted).toBe(
      false
    )
    // 許可ディレクトリの外のリポジトリ。許可を確かめる前の git だけが走る
    await expect(resolveWorkspace(file, [mkRepo()], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
    // 仕掛けたリポジトリと、その worktree を、許可ディレクトリにする。worktree の一覧を取る git が、仕掛けたリポジトリで走る
    for (const [target, dir] of [
      [file, repo],
      [inWt, repo],
      [file, wt],
      [inWt, wt]
    ])
      expect(
        (await resolveWorkspace(target, [dir], GIT_MS)).trusted,
        `${target} ${dir}`
      ).toBe(true)
    expect(fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "").toBe(
      ""
    )
  }, 60_000)

  /** リポジトリと、その外に置いた worktree を作る。worktree の .git ファイルの内容も返す */
  function repoWithWorktree() {
    const repo = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", "-b", "w", wt)
    const pointer = fs.readFileSync(path.join(wt, ".git"), "utf8")
    const inRepo = path.join(repo, "a.ts")
    fs.writeFileSync(inRepo, "export {}\n")
    const inWt = path.join(wt, "x.ts")
    /** 跡地に、同じリポジトリを指す .git ファイルを持つディレクトリを置く。git から見ると、修復した worktree と見分けられない */
    const plant = () => {
      fs.mkdirSync(wt)
      fs.writeFileSync(path.join(wt, ".git"), pointer)
      fs.writeFileSync(inWt, "export {}\n")
    }
    fs.writeFileSync(inWt, "export {}\n")
    return { repo, wt, inRepo, inWt, plant }
  }

  test("無くなっていることを見た worktree の跡地は、.git ファイルを置かれても、信頼しない", async () => {
    const w = repoWithWorktree()
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
    // git worktree remove を使わずに消す。一覧には、パスが残る
    fs.rmSync(w.wt, RM)
    // 無くなっている間に、呼び出しがある
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    w.plant()
    // 許可ディレクトリの外なので、信頼しなければ、許可されない
    await expect(resolveWorkspace(w.inWt, [w.repo], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
    // 何度呼んでも、同じである
    await expect(resolveWorkspace(w.inWt, [w.repo], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
  })

  test("許可ディレクトリが複数あっても、どの許可ディレクトリの worktree も、無くなっていることを見る", async () => {
    // 先の許可ディレクトリで決まる呼び出しでも、後の許可ディレクトリの worktree を見ておく
    const first = mkRepo()
    const inFirst = path.join(first, "a.ts")
    fs.writeFileSync(inFirst, "export {}\n")
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(inFirst, [first, w.repo], GIT_MS)
    w.plant()
    fs.mkdirSync(path.join(w.repo, ".claude"))
    for (const allowed of [
      [first, w.repo],
      [w.repo, first],
      // 別の許可ディレクトリ(同じリポジトリの中のディレクトリ)から着いても、同じである
      [path.join(w.repo, ".claude")]
    ])
      await expect(resolveWorkspace(w.inWt, allowed, GIT_MS)).rejects.toThrow(
        "許可されていないワークスペース"
      )
  })

  test("同時の呼び出しでも、無くなっていることを見た worktree を、信頼しない", async () => {
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await Promise.all(
      Array.from({ length: 8 }, () =>
        resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
      )
    )
    w.plant()
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        resolveWorkspace(i % 2 ? w.inRepo : w.inWt, [w.repo], GIT_MS).then(
          (workspace) => workspace.trusted,
          (e: unknown) => String(e)
        )
      )
    )
    for (const [i, result] of results.entries())
      if (i % 2) expect(result).toBe(true)
      else expect(result).toContain("許可されていないワークスペース")
  })

  test("無くなっていることを見た worktree も、prune して作り直せば、信頼する", async () => {
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    // 一覧から消して、同じパスに、git で作り直す。git を実行できるのは、利用者である
    git(w.repo, "worktree", "prune")
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "add", "-b", "w2", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("prune せずに、add -f で作り直した worktree を、信頼する", async () => {
    // 管理用のディレクトリは、同じ名前で、作り直される。inode は、使い回されることがある。作成の時刻で見分ける
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "add", "-f", "-b", "w2", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("別のパスに作って、元のパスへ git worktree move で移した worktree を、信頼する", async () => {
    // 管理用のディレクトリの名前は、作ったときのパスの末尾から決まる。元のパスの末尾とは、違う名前になる
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "prune")
    const other = path.join(mkdir(), "z")
    git(w.repo, "worktree", "add", "-b", "z", other)
    git(w.repo, "worktree", "move", other, w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("許可ディレクトリが linked worktree でも、prune して作り直した worktree を、信頼する", async () => {
    const w = repoWithWorktree()
    const wt2 = path.join(mkdir(), "wt2")
    git(w.repo, "worktree", "add", "-b", "w2", wt2)
    const inWt2 = path.join(wt2, "y.ts")
    fs.writeFileSync(inWt2, "export {}\n")
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(inWt2, [wt2], GIT_MS)
    git(w.repo, "worktree", "prune")
    // prune と作り直しの間に、呼び出しがある
    await resolveWorkspace(inWt2, [wt2], GIT_MS)
    git(w.repo, "worktree", "add", "-b", "w3", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [wt2], GIT_MS)).trusted).toBe(true)
  })

  test("git worktree move で移している間に、呼び出しがあっても、元のパスへ戻した worktree を、信頼する", async () => {
    // worktree のディレクトリは、無くならない。記録は、付かない
    const w = repoWithWorktree()
    const moved = path.join(mkdir(), "moved")
    git(w.repo, "worktree", "move", w.wt, moved)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "move", moved, w.wt)
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("prune と作り直しの間に、呼び出しが無くても、作り直した worktree を、信頼する", async () => {
    // git worktree prune && git worktree add と、続けて実行する、ふつうの手順である
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "prune")
    git(w.repo, "worktree", "add", "-b", "w2", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("記録した後に、許可ディレクトリが変わっても、prune して作り直した worktree を、信頼する", async () => {
    const w = repoWithWorktree()
    const sub = path.join(w.repo, "sub")
    fs.mkdirSync(sub)
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "prune")
    git(w.repo, "worktree", "add", "-b", "w2", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [sub], GIT_MS)).trusted).toBe(true)
  })

  test("無くなっていた worktree のパスに、別のリポジトリの worktree を作ったら、信頼する", async () => {
    // 記録は、リポジトリごとである。別のリポジトリの worktree には、当てない
    const w = repoWithWorktree()
    const other = mkRepo()
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    git(w.repo, "worktree", "prune")
    git(other, "worktree", "add", "-b", "w2", w.wt)
    fs.writeFileSync(w.inWt, "export {}\n")
    expect((await resolveWorkspace(w.inWt, [other], GIT_MS)).trusted).toBe(true)
  })

  test("管理用のディレクトリを見分ける値は、両方が取れて、違うときだけ、作り直したとする", () => {
    expect(adminReplaced("a:1:1", "a:1:2")).toBe(true)
    expect(adminReplaced("a:1:1", "a:1:1")).toBe(false)
    // 読めなかったときは、分からない。記録を、忘れない
    expect(adminReplaced("a:1:1", undefined)).toBe(false)
    expect(adminReplaced(undefined, "a:1:1")).toBe(false)
    expect(adminReplaced(undefined, undefined)).toBe(false)
  })

  test.skipIf(process.platform === "win32")(
    "生きている別の worktree を、無くなっていた worktree へのシンボリックリンクに替えても、信頼しない",
    async () => {
      const w = repoWithWorktree()
      const wt2 = path.join(mkdir(), "wt2")
      git(w.repo, "worktree", "add", "-b", "w2", wt2)
      fs.rmSync(w.wt, RM)
      await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
      w.plant()
      // 一覧の wt2 の行が、跡地に解決される
      fs.renameSync(wt2, `${wt2}.away`)
      fs.symlinkSync(w.wt, wt2)
      await expect(resolveWorkspace(w.inWt, [w.repo], GIT_MS)).rejects.toThrow(
        "許可されていないワークスペース"
      )
    }
  )

  test.skipIf(process.platform === "win32")(
    "無くなっていた worktree と、生きている worktree を、同じディレクトリへのシンボリックリンクに替えても、信頼しない",
    async () => {
      // 一覧の、まだ見ていない行が、記録したパスと、同じ場所に解決される。記録とは、解決したパスで照らす
      const w = repoWithWorktree()
      const wt2 = path.join(mkdir(), "wt2")
      git(w.repo, "worktree", "add", "-b", "w2", wt2)
      const pointer = fs.readFileSync(path.join(w.wt, ".git"), "utf8")
      fs.rmSync(w.wt, RM)
      await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
      const planted = path.join(mkdir(), "d")
      fs.mkdirSync(planted)
      fs.writeFileSync(path.join(planted, ".git"), pointer)
      const file = path.join(planted, "x.ts")
      fs.writeFileSync(file, "export {}\n")
      fs.symlinkSync(planted, w.wt)
      fs.renameSync(wt2, `${wt2}.away`)
      fs.symlinkSync(planted, wt2)
      await expect(resolveWorkspace(file, [w.repo], GIT_MS)).rejects.toThrow(
        "許可されていないワークスペース"
      )
    }
  )

  test.skipIf(process.platform === "win32")(
    "git が返した一覧に、パスが無くても、無くなっていた worktree の記録を、忘れない",
    async () => {
      // 記録を忘れるのは、管理用のディレクトリが、別のものになったときだけである。git が返す一覧には、頼らない
      const w = repoWithWorktree()
      fs.rmSync(w.wt, RM)
      await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
      // 印のファイルがある間は、一覧の、最初の項目だけを返す、偽の git
      const bin = mkdir()
      const flag = path.join(bin, "short")
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      fs.writeFileSync(
        path.join(bin, "git"),
        `#!/bin/sh\nif [ -e "${flag}" ]; then for a in "$@"; do if [ "$a" = worktree ]; then "${real}" "$@" | sed -n '1,/^$/p'; exit 0; fi; done; fi\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      process.env.PATH = `${bin}${path.delimiter}${original}`
      try {
        fs.writeFileSync(flag, "")
        await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
        fs.rmSync(flag)
        w.plant()
        await expect(
          resolveWorkspace(w.inWt, [w.repo], GIT_MS)
        ).rejects.toThrow("許可されていないワークスペース")
      } finally {
        process.env.PATH = original
      }
    }
  )

  test("別のリポジトリの一覧では、無くなっていた worktree の記録を、忘れない", async () => {
    // 許可ディレクトリの .git を差し替えて、別のリポジトリの一覧を見せても、同じである
    const w = repoWithWorktree()
    const other = mkRepo()
    const inOther = path.join(other, "a.ts")
    fs.rmSync(w.wt, RM)
    await resolveWorkspace(w.inRepo, [w.repo], GIT_MS)
    await resolveWorkspace(inOther, [other], GIT_MS)
    w.plant()
    await expect(resolveWorkspace(w.inWt, [w.repo], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
  })

  test("限界の記録: 呼び出しの無い間に消えて、跡地に置かれた worktree は、信頼する", async () => {
    // 無くなっていることを、見ていない。MCP サーバーの起動の前に用意された跡地も、同じである
    const w = repoWithWorktree()
    fs.rmSync(w.wt, RM)
    w.plant()
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test("消した worktree の跡地に、コミットで届く形(裸のリポジトリの形のディレクトリ)を置いても、リポジトリの外では、信頼しない", async () => {
    const repo = mkRepo()
    const leftover = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", "-b", "w", leftover)
    // git worktree remove を使わずに消す。一覧には、パスが残る
    fs.rmSync(leftover, RM)
    fs.mkdirSync(leftover)
    const inner = path.join(leftover, "g")
    git(leftover, "init", "--bare", "-b", "main", inner)
    git(
      leftover,
      "config",
      "-f",
      path.join(inner, "config"),
      "core.bare",
      "false"
    )
    git(
      leftover,
      "config",
      "-f",
      path.join(inner, "config"),
      "core.worktree",
      ".."
    )
    const file = path.join(inner, "x.ts")
    fs.writeFileSync(file, "export {}\n")
    await expect(resolveWorkspace(file, [repo], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
  })
})

describe("許可ディレクトリと git の設定の形", () => {
  /** リポジトリの外に、worktree を1つ持つリポジトリ */
  const withWorktree = () => {
    const repo = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", "-b", "w", wt)
    const inWt = path.join(wt, "x.ts")
    fs.writeFileSync(inWt, "export {}\n")
    return { repo, wt, inWt }
  }

  test("safe.bareRepository=explicit の設定があっても、一覧に載る worktree を、信頼する", async () => {
    // この設定の下では、git は、.git の中を cwd にした実行を拒む。一覧は、許可ディレクトリを cwd にして取る
    const w = withWorktree()
    const config = path.join(mkdir(), "gitconfig")
    fs.writeFileSync(config, "[safe]\n\tbareRepository = explicit\n")
    const original = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = config
    try {
      expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
        true
      )
      // 許可ディレクトリが worktree で、ワークスペースがメインの worktree の場合
      expect(
        (await resolveWorkspace(path.join(w.repo, "a.ts"), [w.wt], GIT_MS))
          .trusted
      ).toBe(true)
    } finally {
      if (original === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = original
    }
  })

  test("メインの worktree だけに当たる設定が壊れていても、worktree 同士は、信頼する", async () => {
    // 共通の設定の core.worktree は、linked worktree からの git では、無視される。一覧は、許可ディレクトリから取る。
    // submodule に worktree を作って、submodule を git rm で外すと、消えたディレクトリを指す core.worktree が残る
    const w = withWorktree()
    const wt2 = path.join(mkdir(), "wt2")
    git(w.repo, "worktree", "add", "-b", "w2", wt2)
    git(w.repo, "config", "core.worktree", "/nonexist1/nonexist2")
    expect((await resolveWorkspace(w.inWt, [wt2], GIT_MS)).trusted).toBe(true)
  })

  test("core.worktree が、リポジトリの外の、在るディレクトリを指していても、一覧に載る worktree を、信頼する", async () => {
    // 許可ディレクトリのトップレベルは、core.worktree の値になる。一覧は、そこでなく、許可ディレクトリで取る
    const w = withWorktree()
    const elsewhere = mkdir()
    git(w.repo, "config", "core.worktree", elsewhere)
    expect((await resolveWorkspace(w.inWt, [w.repo], GIT_MS)).trusted).toBe(
      true
    )
  })

  test.skipIf(process.platform === "win32")(
    "一覧を取れないときは、共通ディレクトリが同じでも、信頼しない",
    async () => {
      const w = withWorktree()
      // 一覧に載らないディレクトリに、同じリポジトリを指す .git ファイルを置く
      const planted = path.join(mkdir(), "f")
      fs.mkdirSync(planted)
      fs.copyFileSync(path.join(w.wt, ".git"), path.join(planted, ".git"))
      const file = path.join(planted, "a.ts")
      fs.writeFileSync(file, "export {}\n")
      // 許可ディレクトリでの一覧の取得だけが、失敗する、偽の git
      const bin = mkdir()
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      fs.writeFileSync(
        path.join(bin, "git"),
        `#!/bin/sh\ncase "$PWD" in "${w.repo}") for a in "$@"; do if [ "$a" = worktree ]; then exit 1; fi; done;; esac\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      process.env.PATH = `${bin}${path.delimiter}${original}`
      try {
        await expect(resolveWorkspace(file, [w.repo], GIT_MS)).rejects.toThrow(
          "許可されていないワークスペース"
        )
      } finally {
        process.env.PATH = original
      }
    }
  )

  test("bare リポジトリの worktree を、消して、prune して作り直したら、信頼する", async () => {
    // 管理用のディレクトリは、共通ディレクトリ(bare リポジトリそのもの)の下にある。メインの worktree の下の .git ではない
    const seed = mkRepo()
    const bare = path.join(mkdir(), "p.git")
    git(seed, "clone", "--bare", seed, bare)
    const w1 = path.join(mkdir(), "w1")
    const w2 = path.join(mkdir(), "w2")
    git(bare, "worktree", "add", "-b", "b1", w1)
    git(bare, "worktree", "add", "-b", "b2", w2)
    const inW1 = path.join(w1, "y.ts")
    fs.writeFileSync(inW1, "export {}\n")
    fs.rmSync(w2, RM)
    await resolveWorkspace(inW1, [w1], GIT_MS)
    git(bare, "worktree", "prune")
    git(bare, "worktree", "add", "-b", "b3", w2)
    const file = path.join(w2, "x.ts")
    fs.writeFileSync(file, "export {}\n")
    expect((await resolveWorkspace(file, [w1], GIT_MS)).trusted).toBe(true)
  })

  test("bare リポジトリの worktree 同士は、信頼する", async () => {
    const seed = mkRepo()
    const bare = path.join(mkdir(), "p.git")
    git(seed, "clone", "--bare", seed, bare)
    const w1 = path.join(mkdir(), "w1")
    const w2 = path.join(mkdir(), "w2")
    git(bare, "worktree", "add", "-b", "b1", w1)
    git(bare, "worktree", "add", "-b", "b2", w2)
    const file = path.join(w2, "x.ts")
    fs.writeFileSync(file, "export {}\n")
    expect((await resolveWorkspace(file, [w1], GIT_MS)).trusted).toBe(true)
  })

  test("許可ディレクトリが .git の中か、bare リポジトリなら、そのリポジトリの worktree を、信頼しない", async () => {
    // 許可ディレクトリのトップレベルを求められない。一覧に載る worktree も、信頼しない
    const w = withWorktree()
    for (const allowed of [
      path.join(w.repo, ".git"),
      path.join(w.repo, ".git", "worktrees", "wt")
    ])
      await expect(
        resolveWorkspace(w.inWt, [allowed], GIT_MS),
        allowed
      ).rejects.toThrow("許可されていないワークスペース")
    const bare = path.join(mkdir(), "p.git")
    git(w.repo, "clone", "--bare", w.repo, bare)
    const bw = path.join(mkdir(), "bw")
    git(bare, "worktree", "add", "-b", "b1", bw)
    const file = path.join(bw, "x.ts")
    fs.writeFileSync(file, "export {}\n")
    await expect(resolveWorkspace(file, [bare], GIT_MS)).rejects.toThrow(
      "許可されていないワークスペース"
    )
  })
})

// かかった時間は、performance.now() で測る。Date.now() は、時計の補正で飛ぶことがある(WSL2 で、2秒あまり進んだ)
describe("git の打ち切り", () => {
  /**
   * dir を cwd にした git のうち、引数に word を含むものだけが seconds 秒かかる、偽の git を PATH の先頭に置く。
   * 戻り値で、元に戻す。一覧の取得は、許可ディレクトリを cwd にして走る
   */
  const slowWorktreeList = (
    dir: string,
    seconds: number,
    word = "worktree"
  ) => {
    const bin = mkdir()
    const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
    fs.writeFileSync(
      path.join(bin, "git"),
      `#!/bin/sh\ncase "$PWD" in "${dir}") for a in "$@"; do if [ "$a" = ${word} ]; then : > "${bin}/started"; sleep ${seconds}; fi; done;; esac\nexec "${real}" "$@"\n`,
      { mode: 0o755 }
    )
    const original = process.env.PATH
    process.env.PATH = `${bin}${path.delimiter}${original}`
    const restore = () => {
      process.env.PATH = original
    }
    /** 遅らせる git が、眠り始めるまで待つ */
    restore.started = async () => {
      while (!fs.existsSync(path.join(bin, "started")))
        await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return restore
  }

  test.skipIf(process.platform === "win32")(
    "git を打ち切った許可ディレクトリがあっても、ほかの許可ディレクトリの下のファイルは、信頼しない扱いで通す",
    async () => {
      // 打ち切った許可ディレクトリが、信頼する根拠になったかは、分からない。信頼しない方に倒して、呼び出しは通す
      const slow = mkRepo()
      const box = mkdir()
      const inner = path.join(box, "c")
      fs.mkdirSync(inner)
      git(inner, "init", "-q")
      const file = path.join(inner, "a.ts")
      fs.writeFileSync(file, "export {}\n")
      const restore = slowWorktreeList(slow, 5)
      try {
        const began = performance.now()
        expect((await resolveWorkspace(file, [slow, box], 500)).trusted).toBe(
          false
        )
        // 一覧の取得を、打ち切っている
        expect(performance.now() - began).toBeGreaterThan(400)
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "許可ディレクトリで一覧を取れなくても、そのリポジトリのトップレベルは、信頼する",
    async () => {
      // 許可ディレクトリは、リポジトリの中のディレクトリ。そこでの一覧の取得だけが、打ち切りになる
      const repo = mkRepo()
      const sub = path.join(repo, "sub")
      fs.mkdirSync(sub)
      // 一覧の取得は、許可ディレクトリで走る。メインの worktree を求める git は、トップレベルで走るので、遅れない
      const restore = slowWorktreeList(sub, 5)
      try {
        const began = performance.now()
        expect(
          (await resolveWorkspace(path.join(repo, "a.ts"), [sub], 500)).trusted
        ).toBe(true)
        // 一覧の取得を、打ち切っている
        expect(performance.now() - began).toBeGreaterThan(400)
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "ほかの許可ディレクトリを待っている間に、無くなったと記録された worktree は、待っていた呼び出しも、信頼しない",
    async () => {
      const repo = mkRepo()
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      const slow = mkRepo()
      const restore = slowWorktreeList(slow, 4)
      try {
        // 先の呼び出しは、repo の一覧を取った後、slow の一覧を待つ
        const waiting = resolveWorkspace(inWt, [repo, slow], 20_000).then(
          (w) => `trusted=${w.trusted}`,
          (e: unknown) => String((e as Error).message)
        )
        await new Promise((resolve) => setTimeout(resolve, 1500))
        // その間に、worktree が消え、別の呼び出しが、それを見て、跡地が現れる
        fs.renameSync(wt, `${wt}.gone`)
        await resolveWorkspace(path.join(repo, "a.ts"), [repo], 20_000)
        fs.renameSync(`${wt}.gone`, wt)
        expect(await waiting).toContain("許可されていないワークスペース")
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "一覧を取る前に、許可ディレクトリが、別のリポジトリになっても、その一覧で、記録を直さない",
    async () => {
      // 共通ディレクトリと一覧は、別々の git で取る。その間に、許可ディレクトリに .git が置かれると、一覧は、別のリポジトリのものになる
      const repo = mkRepo()
      const sub = path.join(repo, "sub")
      fs.mkdirSync(sub)
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      const inRepo = path.join(repo, "a.ts")
      // 無くなっていることを、見ておく
      fs.renameSync(wt, `${wt}.gone`)
      await resolveWorkspace(inRepo, [sub], 20_000)
      const restore = slowWorktreeList(sub, 3)
      try {
        const during = resolveWorkspace(inRepo, [sub], 20_000)
        // 共通ディレクトリを求め終えて、一覧の取得に入ってから、.git を置く
        await restore.started()
        git(sub, "init", "-q", "-b", "main")
        await during
      } finally {
        restore()
      }
      fs.renameSync(path.join(sub, ".git"), path.join(sub, "git.away"))
      fs.renameSync(`${wt}.gone`, wt)
      await expect(resolveWorkspace(inWt, [sub], 20_000)).rejects.toThrow(
        "許可されていないワークスペース"
      )
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "一覧の最初の行の照合を通る、別のリポジトリの一覧に載るパスを、信頼しない",
    async () => {
      // 一覧の最初の行は、git が、共通ディレクトリから作る。裸のリポジトリなら、そのディレクトリそのものになる。
      // その中に、元のリポジトリの .git へのリンクを置くと、最初の行の照合は通る。
      // 信頼を決める前に、許可ディレクトリの共通ディレクトリを、求め直して、照らす
      const repo = mkRepo()
      const sub = path.join(repo, "sub")
      fs.mkdirSync(sub)
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const other = path.join(sub, "other")
      git(repo, "clone", "-q", "--bare", repo, other)
      const listed = path.join(sub, "p")
      git(other, "worktree", "add", "-q", "-b", "p", listed)
      // 一覧に載るディレクトリを、元のリポジトリの worktree を名乗る形にする
      fs.copyFileSync(path.join(wt, ".git"), path.join(listed, ".git"))
      fs.symlinkSync(path.join(repo, ".git"), path.join(other, ".git"))
      const file = path.join(listed, "x.ts")
      fs.writeFileSync(file, "export {}\n")
      const restore = slowWorktreeList(sub, 3)
      try {
        const during = resolveWorkspace(file, [sub], 20_000)
        // 共通ディレクトリを求め終えて、一覧の取得に入ってから、.git を置く
        await restore.started()
        fs.writeFileSync(path.join(sub, ".git"), `gitdir: ${other}\n`)
        // 許可ディレクトリの下なので、呼び出しは通る。信頼は、しない
        expect((await during).trusted).toBe(false)
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "ほかの許可ディレクトリの一覧を待つ間に消された worktree の跡地を、先に取った一覧で、信頼しない",
    async () => {
      // 一覧は、どの許可ディレクトリの分も、先に取る。遅い一覧を待つ間に、worktree が消されることがある。
      // 信頼を決める前に、一覧を取り直す
      const slow = mkRepo()
      const repo = mkRepo()
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      const restore = slowWorktreeList(slow, 4)
      // repo を cwd にした一覧の取得が終わったら、印のファイルを作る、偽の git を、さらに前に置く
      const bin = mkdir()
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      const listed = path.join(bin, "listed")
      fs.writeFileSync(
        path.join(bin, "git"),
        `#!/bin/sh\ncase "$PWD" in "${repo}") for a in "$@"; do if [ "$a" = worktree ]; then "${real}" "$@"; s=$?; : > "${listed}"; exit $s; fi; done;; esac\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`
      try {
        const during = resolveWorkspace(inWt, [slow, repo], 20_000)
        await restore.started()
        // repo の一覧が、取り終わるのを待つ
        while (!fs.existsSync(listed))
          await new Promise((resolve) => setTimeout(resolve, 20))
        git(repo, "worktree", "remove", "--force", wt)
        fs.mkdirSync(wt)
        fs.writeFileSync(
          path.join(wt, ".git"),
          `gitdir: ${path.join(repo, ".git")}\n`
        )
        fs.writeFileSync(inWt, "export {}\n")
        await expect(during).rejects.toThrow("許可されていないワークスペース")
      } finally {
        restore()
      }
    },
    30_000
  )

  test("同じ worktree への同時の呼び出しは、どれも、信頼する", async () => {
    // 信頼を決める前の、一覧の取り直しは、同時の呼び出しで分け合う。分け合っても、どの呼び出しも、決められる
    const repo = mkRepo()
    const wt = path.join(mkdir(), "wt")
    git(repo, "worktree", "add", "-b", "w", wt)
    const inWt = path.join(wt, "x.ts")
    fs.writeFileSync(inWt, "export {}\n")
    const results = await Promise.all(
      [0, 1, 2, 3].map(() => resolveWorkspace(inWt, [repo], 20_000))
    )
    expect(results.map((w) => w.trusted)).toEqual([true, true, true, true])
  }, 30_000)

  describe("worktree の一覧の、パスの読み方", () => {
    /** dir に、コミット済みのリポジトリを作る */
    const initRepo = (dir: string) => {
      fs.mkdirSync(dir, { recursive: true })
      git(dir, "init", "-b", "main")
      fs.writeFileSync(path.join(dir, "a.ts"), "export {}\n")
      git(dir, "add", "a.ts")
      git(dir, "commit", "-m", "init")
      return dir
    }
    /** repo の worktree を wt に作り、その中のファイルが、信頼されるかを返す */
    const trustedIn = async (repo: string, wt: string) => {
      git(repo, "worktree", "add", "-b", "w", wt)
      const file = path.join(wt, "x.ts")
      fs.writeFileSync(file, "export {}\n")
      return (await resolveWorkspace(file, [repo], GIT_MS)).trusted
    }

    test("ASCII でない文字を含むパスの worktree を、信頼する", async () => {
      // #221 は、git が、パスを引用符付きで出して、解決できなくなると推定していた。git 2.43 では、行で読む形でも通る。
      // 読み方を変えても、通り続けることを確かめる
      expect(await trustedIn(mkRepo(), path.join(mkdir(), "作業 ツリー"))).toBe(
        true
      )
    })

    test("メインの worktree のパスが、ASCII でない文字を含んでも、worktree を信頼する", async () => {
      const repo = initRepo(path.join(mkdir(), "リポジトリ"))
      expect(await trustedIn(repo, path.join(mkdir(), "wt"))).toBe(true)
    })

    test.skipIf(process.platform === "win32")(
      "改行を含むパスの worktree を、信頼する",
      async () => {
        expect(await trustedIn(mkRepo(), path.join(mkdir(), "a\nb"))).toBe(true)
      }
    )

    test.skipIf(process.platform === "win32")(
      "メインの worktree のパスが、改行を含んでも、worktree を信頼する",
      async () => {
        const repo = initRepo(path.join(mkdir(), "re\npo"))
        expect(await trustedIn(repo, path.join(mkdir(), "wt"))).toBe(true)
      }
    )

    /** repo に worktree wt を作り、その管理用のディレクトリを指す .git ファイルを持つ、一覧に無いディレクトリを作る */
    const unlisted = (repo: string) => {
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const dir = mkdir()
      fs.writeFileSync(
        path.join(dir, ".git"),
        `gitdir: ${path.join(repo, ".git", "worktrees", "wt")}\n`
      )
      const file = path.join(dir, "x.ts")
      fs.writeFileSync(file, "export {}\n")
      return { wt, dir, file }
    }

    test.skipIf(process.platform === "win32")(
      "worktree のパスの中の、改行と worktree で始まる行を、一覧の項目にしない",
      async () => {
        // 行で読むと、パスの中の「改行 + worktree <ディレクトリ>」が、別の項目になる。git が挙げていないディレクトリが、一覧に載る
        const repo = mkRepo()
        const { dir, file } = unlisted(repo)
        git(
          repo,
          "worktree",
          "add",
          "-b",
          "w2",
          path.join(mkdir(), `x\nworktree ${dir}`)
        )
        await expect(resolveWorkspace(file, [repo], GIT_MS)).rejects.toThrow(
          "許可されていないワークスペース"
        )
      }
    )

    test.skipIf(process.platform === "win32")(
      "gitdir ファイルの中の、改行と worktree で始まる行を、一覧の項目にしない",
      async () => {
        const repo = mkRepo()
        const { wt, dir, file } = unlisted(repo)
        fs.writeFileSync(
          path.join(repo, ".git", "worktrees", "wt", "gitdir"),
          `${wt}/.git\nworktree ${dir}/.git\n`
        )
        await expect(resolveWorkspace(file, [repo], GIT_MS)).rejects.toThrow(
          "許可されていないワークスペース"
        )
      }
    )

    test.skipIf(process.platform === "win32")(
      "-z を知らない git でも、worktree を信頼する",
      async () => {
        // git 2.36 より前は、worktree list の -z を知らず、使い方の誤りとして、終了コード129で終わる
        const repo = mkRepo()
        const bin = mkdir()
        const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
        fs.writeFileSync(
          path.join(bin, "git"),
          `#!/bin/sh\nfor a in "$@"; do if [ "$a" = -z ]; then echo "error: unknown switch \\\`z'" >&2; exit 129; fi; done\nexec "${real}" "$@"\n`,
          { mode: 0o755 }
        )
        const original = process.env.PATH
        process.env.PATH = `${bin}${path.delimiter}${original}`
        try {
          expect(await trustedIn(repo, path.join(mkdir(), "wt"))).toBe(true)
        } finally {
          process.env.PATH = original
        }
      }
    )
  })

  test.skipIf(process.platform === "win32")(
    "一覧を取る前に、許可ディレクトリが、別のリポジトリになっても、その一覧に載るパスを、信頼しない",
    async () => {
      // 一覧の最初の行を、共通ディレクトリと照らして、別のリポジトリの一覧を捨てる
      const repo = mkRepo()
      const sub = path.join(repo, "sub")
      fs.mkdirSync(sub)
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      // sub を、別のリポジトリにして、その worktree を作る。worktree の .git ファイルを、repo の worktree を指すものに替える。
      // repo の一覧には、載らない。sub のリポジトリの一覧には、載る
      git(sub, "init", "-q", "-b", "main")
      fs.writeFileSync(path.join(sub, "n.ts"), "export {}\n")
      git(sub, "add", "n.ts")
      git(sub, "commit", "-q", "-m", "n")
      const planted = path.join(mkdir(), "p")
      git(sub, "worktree", "add", "-q", "-b", "p", planted)
      fs.copyFileSync(path.join(wt, ".git"), path.join(planted, ".git"))
      const file = path.join(planted, "x.ts")
      fs.writeFileSync(file, "export {}\n")
      // いったん、sub を、repo の中の、ただのディレクトリに戻す
      fs.renameSync(path.join(sub, ".git"), path.join(sub, "git.away"))
      const restore = slowWorktreeList(sub, 3)
      try {
        const during = resolveWorkspace(file, [sub], 20_000).then(
          (w) => `trusted=${w.trusted}`,
          (e: unknown) => String((e as Error).message)
        )
        // 共通ディレクトリを求め終えて、一覧の取得に入ってから、sub を、別のリポジトリにする
        await restore.started()
        fs.renameSync(path.join(sub, "git.away"), path.join(sub, ".git"))
        expect(await during).toContain("許可されていないワークスペース")
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "ワークスペースの共通ディレクトリを求める git が、1回失敗しても、次の許可ディレクトリで、信頼する",
    async () => {
      const repo = mkRepo()
      const wt = path.join(mkdir(), "wt")
      const wt2 = path.join(mkdir(), "wt2")
      git(repo, "worktree", "add", "-b", "w", wt)
      git(repo, "worktree", "add", "-b", "w2", wt2)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      // wt を cwd にした、共通ディレクトリを求める git が、最初の1回だけ、失敗する
      const bin = mkdir()
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      fs.writeFileSync(
        path.join(bin, "git"),
        `#!/bin/sh\ncase "$PWD" in "${wt}") for a in "$@"; do if [ "$a" = --git-common-dir ] && [ ! -e "${bin}/done" ]; then : > "${bin}/done"; exit 128; fi; done;; esac\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      process.env.PATH = `${bin}${path.delimiter}${original}`
      try {
        expect(
          (await resolveWorkspace(inWt, [repo, wt2], GIT_MS)).trusted
        ).toBe(true)
        expect(fs.existsSync(path.join(bin, "done"))).toBe(true)
      } finally {
        process.env.PATH = original
      }
    }
  )

  test.skipIf(process.platform === "win32")(
    "信頼すると決める最後の git の間に、無くなったと記録された worktree は、信頼しない",
    async () => {
      const repo = mkRepo()
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      // ワークスペースの共通ディレクトリを求める git だけが、遅い
      const restore = slowWorktreeList(wt, 4, "--git-common-dir")
      try {
        const waiting = resolveWorkspace(inWt, [repo], 20_000).then(
          (w) => `trusted=${w.trusted}`,
          (e: unknown) => String((e as Error).message)
        )
        await new Promise((resolve) => setTimeout(resolve, 1500))
        fs.renameSync(wt, `${wt}.gone`)
        await resolveWorkspace(path.join(repo, "a.ts"), [repo], 20_000)
        fs.renameSync(`${wt}.gone`, wt)
        expect(await waiting).toContain("許可されていないワークスペース")
      } finally {
        restore()
      }
    },
    30_000
  )

  test("許可ディレクトリに、通常のファイルがあっても、ほかの許可ディレクトリで決める", async () => {
    // cwd がファイルだと、git を起動できない。git の管理下に無い許可ディレクトリと、同じに扱う
    const repo = mkRepo()
    const file = path.join(repo, "a.ts")
    const note = path.join(mkdir(), "note.txt")
    fs.writeFileSync(note, "x")
    for (const allowed of [
      [repo, note],
      [note, repo]
    ])
      expect((await resolveWorkspace(file, allowed, GIT_MS)).trusted).toBe(true)
  })

  test.skipIf(process.platform === "win32")(
    "git が、どの実行でも固まる許可ディレクトリがあっても、待つのは、上限の時間の1回ぶんである",
    async () => {
      // 固まる許可ディレクトリは、2つ。順に待つと、その数だけ、待ちが増える
      const stuck = mkRepo()
      const stuck2 = mkRepo()
      const fast = mkRepo()
      const bin = mkdir()
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      fs.writeFileSync(
        path.join(bin, "git"),
        `#!/bin/sh\ncase "$PWD" in "${stuck}"*|"${stuck2}"*) exec sleep 30;; esac\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      process.env.PATH = `${bin}${path.delimiter}${original}`
      try {
        const began = performance.now()
        expect(
          (
            await resolveWorkspace(
              path.join(fast, "a.ts"),
              [stuck, stuck2, fast],
              2000
            )
          ).trusted
        ).toBe(true)
        // 1回ぶんは2秒、2回ぶんは4秒。固まった git を、打ち切っている
        expect(performance.now() - began).toBeGreaterThan(1800)
        expect(performance.now() - began).toBeLessThan(3500)
      } finally {
        process.env.PATH = original
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "先に並んだ、別の許可ディレクトリの一覧の取得が失敗しても、後の呼び出しは、信頼できる",
    async () => {
      const repo = mkRepo()
      const tmp = path.join(repo, "tmpdir")
      fs.mkdirSync(tmp)
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const inWt = path.join(wt, "x.ts")
      fs.writeFileSync(inWt, "export {}\n")
      const inRepo = path.join(repo, "a.ts")
      const restore = slowWorktreeList(repo, 2)
      try {
        const settle = (p: Promise<unknown>) => p.catch(() => undefined)
        const first = settle(resolveWorkspace(inRepo, [repo], 20_000))
        await new Promise((resolve) => setTimeout(resolve, 400))
        // 次の処理を並べるのは、tmpdir を許可ディレクトリにした呼び出しである
        const second = settle(resolveWorkspace(inRepo, [tmp], 20_000))
        await new Promise((resolve) => setTimeout(resolve, 300))
        const third = resolveWorkspace(inWt, [repo], 20_000)
        fs.renameSync(tmp, `${tmp}.gone`)
        expect((await third).trusted).toBe(true)
        await Promise.all([first, second])
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "遅い許可ディレクトリがあっても、同時の呼び出しは、一覧の取得を分け合い、列にならない",
    async () => {
      const slow = mkRepo()
      const fast = mkRepo()
      const file = path.join(fast, "a.ts")
      const restore = slowWorktreeList(slow, 3)
      try {
        const began = performance.now()
        await Promise.all(
          [0, 1, 2, 3].map(() => resolveWorkspace(file, [fast, slow], 20_000))
        )
        // 分け合えば、2回ぶん(約6秒)。1件ずつ列になると、4回ぶん(約12秒)。遅い一覧の取得を、待っている
        expect(performance.now() - began).toBeGreaterThan(2500)
        expect(performance.now() - began).toBeLessThan(9000)
      } finally {
        restore()
      }
    },
    40_000
  )

  test.skipIf(process.platform === "win32")(
    "git の遅いリポジトリがあっても、ほかのリポジトリへの呼び出しは、その後ろで待たない",
    async () => {
      const slow = mkRepo()
      const fast = mkRepo()
      const restore = slowWorktreeList(slow, 5)
      try {
        const slowCall = resolveWorkspace(
          path.join(slow, "a.ts"),
          [slow],
          20_000
        ).then(() => "slow")
        // 遅い方が、一覧の取得に入ってから、速い方を始める。偽の git は、一覧の取得で5秒眠る
        await new Promise((resolve) => setTimeout(resolve, 1000))
        // 1列に並んでいれば、遅い方の一覧の取得(残り約4秒)が終わるまで、待つことになる
        const began = performance.now()
        await resolveWorkspace(path.join(fast, "a.ts"), [fast], 20_000)
        expect(performance.now() - began).toBeLessThan(2500)
        // 遅い方は、まだ終わっていない
        expect(await Promise.race([slowCall, Promise.resolve("pending")])).toBe(
          "pending"
        )
        await slowCall
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "ほかの許可ディレクトリで git を打ち切っても、決められる呼び出しは、失敗しない",
    async () => {
      const slow = mkRepo()
      const fast = mkRepo()
      const file = path.join(fast, "a.ts")
      // slow のリポジトリでだけ、worktree list が、上限より長くかかる、偽の git
      const restore = slowWorktreeList(slow, 5)
      try {
        for (const allowed of [
          [slow, fast],
          [fast, slow]
        ]) {
          const began = performance.now()
          expect((await resolveWorkspace(file, allowed, 500)).trusted).toBe(
            true
          )
          // 一覧の取得を、打ち切っている
          expect(performance.now() - began).toBeGreaterThan(400)
        }
      } finally {
        restore()
      }
    },
    30_000
  )

  test.skipIf(process.platform === "win32")(
    "許可の判定の途中で git を打ち切ったら、「許可されていない」でなく、打ち切ったことを返す",
    async () => {
      const repo = mkRepo()
      // リポジトリの外に置いた worktree。一覧に載っていることで、信頼する。一覧を取れないと、許可の判定が決まらない
      const wt = path.join(mkdir(), "wt")
      git(repo, "worktree", "add", "-b", "w", wt)
      const file = path.join(wt, "a.ts")
      // worktree list だけが、上限より長くかかる、偽の git
      const dir = mkdir()
      const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim()
      fs.writeFileSync(
        path.join(dir, "git"),
        `#!/bin/sh\nfor a in "$@"; do if [ "$a" = worktree ]; then sleep 5; fi; done\nexec "${real}" "$@"\n`,
        { mode: 0o755 }
      )
      const original = process.env.PATH
      process.env.PATH = `${dir}${path.delimiter}${original}`
      try {
        const err = await resolveWorkspace(file, [repo], 500).catch(
          (e: unknown) => e
        )
        expect(err).toBeInstanceOf(WorkspaceError)
        expect(String((err as Error).message)).toContain("打ち切った")
        expect(String((err as Error).message)).not.toContain("許可されていない")
      } finally {
        process.env.PATH = original
      }
    }
  )
})

describe("runGit", () => {
  test("runGit は、受け継いだ GIT_DIR に左右されない", async () => {
    const repo = mkRepo()
    const other = mkRepo()
    const saved = process.env.GIT_DIR
    process.env.GIT_DIR = path.join(other, ".git")
    try {
      const top = await runGit(repo, ["rev-parse", "--show-toplevel"], GIT_MS)
      expect(fs.realpathSync.native(top.trim())).toBe(repo)
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR
      else process.env.GIT_DIR = saved
    }
  })

  test("失敗は WorkspaceError", async () => {
    await expect(
      runGit(tmp, ["rev-parse", "--show-toplevel"], GIT_MS)
    ).rejects.toBeInstanceOf(WorkspaceError)
  })
})
