import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { runTs } from "../testing/run-ts.js"
import {
  fakeBin,
  gitRepo,
  mockEnv,
  runScript,
  SCRIPT,
  tmpdir
} from "./helpers/check-intent-env-fixtures.js"

// GitLab・Backlog・Cloudflare Artifacts の判定と、glab・bee の状態(Issue #405)。

const svc = (url: string, args: string[] = []) => {
  const out = runScript(gitRepo(url), undefined, {}, args)
  return [out.remoteService, out.remotePath]
}

test("remoteService と remotePath: 各サービスの URL 形式", () => {
  expect(svc("git@github.com:owner/repo.git")).toEqual(["github", "owner/repo"])
  expect(svc("git@gitlab.com:group/sub/repo.git")).toEqual([
    "gitlab",
    "group/sub/repo"
  ])
  expect(svc("https://gitlab.com:8443/group/sub/repo.git")).toEqual([
    "gitlab",
    "group/sub/repo"
  ])
  expect(svc("ssh://git@gitlab.com:2222/g/repo.git")).toEqual([
    "gitlab",
    "g/repo"
  ])
  expect(svc("sp@sp.git.backlog.com:/PROJ/repo.git")).toEqual([
    "backlog",
    "PROJ/repo"
  ])
  expect(svc("https://sp.backlog.com/git/PROJ/repo.git")).toEqual([
    "backlog",
    "PROJ/repo"
  ])
  expect(svc("https://sp.backlog.jp/git/PROJ/repo.git")).toEqual([
    "backlog",
    "PROJ/repo"
  ])
  expect(
    svc("https://acc123.artifacts.cloudflare.net/git/ns/repo.git")
  ).toEqual(["artifacts", "ns/repo"])
})

test("部分一致のホストと未知のホストは null", () => {
  for (const url of [
    "git@notgitlab.com:a/b.git",
    "https://x.backlog.com.evil.example/git/P/r.git",
    "https://x.artifacts.cloudflare.net.evil.example/git/n/r.git",
    "git@git.example.com:a/b.git"
  ])
    expect(svc(url)).toEqual([null, null])
  expect(svc("git@github.com:o/r.git")[0]).toBe("github")
  expect(runScript(gitRepo()).remoteService).toBe(null)
})

test("引数のホスト: 完全一致だけが対象になる", () => {
  expect(
    svc("git@git.example.com:a/b/c.git", [
      "--gitlab-host",
      "https://git.example.com"
    ])
  ).toEqual(["gitlab", "a/b/c"])
  expect(
    svc("https://git.example.com:8443/a/b.git", [
      "--gitlab-host",
      "git.example.com:8443"
    ])
  ).toEqual(["gitlab", "a/b"])
  expect(
    svc("https://bl.example.com/git/P/r.git", [
      "--backlog-host",
      "bl.example.com"
    ])
  ).toEqual(["backlog", "P/r"])
  // Web の URL のポートは、ssh の remote とは比べない
  expect(
    svc("ssh://git@git.example.com:2222/a/b.git", [
      "--gitlab-host",
      "https://git.example.com:8443"
    ])
  ).toEqual(["gitlab", "a/b"])
  // http(s) の remote は、ポートが違えば別のホストとして扱う
  expect(
    svc("http://git.example.com/a/b.git", [
      "--gitlab-host",
      "https://git.example.com:8443"
    ])
  ).toEqual([null, null])
  expect(
    svc("git@git.example.com:a/b.git", ["--gitlab-host", "example.com"])
  ).toEqual([null, null])
})

test("既存のキーは Backlog・GitLab のリモートで影響を受けない", () => {
  const out = runScript(gitRepo("git@gitlab.com:g/r.git"))
  expect(out.remoteHost).toBe("gitlab.com")
  // サブグループは今の正規表現では読めず、従来どおり remoteHost も null
  expect(runScript(gitRepo("git@gitlab.com:g/s/r.git")).remoteHost).toBe(null)
  expect(out.repoSlug).toBe(null)
  for (const k of [
    "ghInstalled",
    "ghAuthenticated",
    "ghVersion",
    "ghAttachSupported"
  ])
    expect(k in out).toBe(true)
})

// 引数を logFile に追記し、--version には version を返し、他は status で終わるスタブ。
function stub(version: string, logFile: string, authStatus: number): string {
  return [
    "#!/bin/sh",
    `echo "$@" >> ${logFile}`,
    `if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi`,
    `exit ${authStatus}`,
    ""
  ].join("\n")
}

const lines = (f: string) =>
  fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n") : []

test("glab・bee が無ければ installed false、関わるなら authenticated false", () => {
  const out = runScript(gitRepo("git@gitlab.com:a/b.git"))
  expect(out.glab).toEqual({
    installed: false,
    version: null,
    authenticated: false
  })
  expect(out.bee).toEqual({
    installed: false,
    version: null,
    authenticated: null
  })
  expect(runScript(gitRepo("sp@sp.git.backlog.com:/P/r.git")).bee).toEqual({
    installed: false,
    version: null,
    authenticated: false
  })
})

test("glab: GitLab のリモートで認証を --hostname 付きで確かめる", () => {
  const log = path.join(tmpdir(), "glab.log")
  const bin = fakeBin({ glab: stub("glab 1.139.0 (98e158fce)", log, 0) })
  const out = runScript(gitRepo("https://gitlab.com/a/b.git"), [bin])
  expect(out.glab).toEqual({
    installed: true,
    version: "1.139.0",
    authenticated: true
  })
  expect(lines(log)).toEqual(["--version", "auth status --hostname gitlab.com"])
})

test("glab: 引数のホストを優先し、未認証なら false", () => {
  const log = path.join(tmpdir(), "glab.log")
  const bin = fakeBin({ glab: stub("glab 1.139.0", log, 1) })
  const out = runScript(gitRepo(), [bin], {}, [
    "--gitlab-host",
    "https://gl.example.com:8443/x"
  ])
  expect(out.glab.authenticated).toBe(false)
  expect(lines(log)[1]).toBe("auth status --hostname gl.example.com:8443")
})

test("glab・bee: 関わらないときは認証を呼ばず authenticated が null", () => {
  const dir = tmpdir()
  const glabLog = path.join(dir, "glab.log")
  const beeLog = path.join(dir, "bee.log")
  const bin = fakeBin({
    glab: stub("glab 1.0.0", glabLog, 0),
    bee: stub("1.2.1", beeLog, 0)
  })
  const out = runScript(gitRepo("git@github.com:o/r.git"), [bin])
  expect(out.glab).toEqual({
    installed: true,
    version: "1.0.0",
    authenticated: null
  })
  expect(out.bee).toEqual({
    installed: true,
    version: "1.2.1",
    authenticated: null
  })
  expect(lines(glabLog)).toEqual(["--version"])
  expect(lines(beeLog)).toEqual(["--version"])
})

test("bee: SSH のホストは --space で .git を除き、引数だけでも確かめる", () => {
  const log = path.join(tmpdir(), "bee.log")
  const bin = fakeBin({ bee: stub("1.2.1", log, 0) })
  const out = runScript(gitRepo("sp@sp.git.backlog.com:/P/r.git"), [bin])
  expect(out.bee).toEqual({
    installed: true,
    version: "1.2.1",
    authenticated: true
  })
  expect(lines(log)[1]).toBe("user me --json id --space sp.backlog.com")

  const log2 = path.join(tmpdir(), "bee.log")
  const bin2 = fakeBin({ bee: stub("1.2.1", log2, 1) })
  const out2 = runScript(gitRepo("git@github.com:o/r.git"), [bin2], {}, [
    "--backlog-host",
    "https://sp.backlog.jp"
  ])
  expect(out2.bee.authenticated).toBe(false)
  expect(lines(log2)[1]).toBe("user me --json id --space sp.backlog.jp")
})

test("--github-host: remote が GitHub でなくても、課題のホストで gh の認証を確かめる", () => {
  const log = path.join(tmpdir(), "gh.log")
  const gh = [
    "#!/bin/sh",
    `echo "$@" >> ${log}`,
    'if [ "$1" = "--version" ]; then echo "gh version 2.99.0"; exit 0; fi',
    '[ "$4" = "github.com" ]',
    ""
  ].join("\n")
  const repo = gitRepo("git@gitlab.com:g/r.git")
  const bin = fakeBin({ gh })
  expect(runScript(repo, [bin]).ghAuthenticated).toBe(false)
  const out = runScript(repo, [bin], {}, ["--github-host", "github.com"])
  expect(out.ghAuthenticated).toBe(true)
  expect(out.repoSlug).toBe(null)
  expect(lines(log)).toContain("auth status --hostname github.com")
})

test("引数の順は問わず、projectDir は位置引数として使える", () => {
  const dir = gitRepo("git@git.example.com:a/b.git")
  const stdout = runTs(SCRIPT, ["--gitlab-host", "git.example.com", dir], {
    env: mockEnv(fakeBin())
  })
  const out = JSON.parse(stdout)
  expect(out.repoRoot).toBe(dir)
  expect(out.remoteService).toBe("gitlab")
})

test("値の無い --gitlab-host は、次のフラグを値として読まない", () => {
  const url = "https://bl.example.com/git/P/r.git"
  expect(
    svc(url, ["--gitlab-host", "--backlog-host", "bl.example.com"])
  ).toEqual(["backlog", "P/r"])
  expect(svc(url, ["--gitlab-host"])).toEqual([null, null])
})

test("出力は、http(s) の URL に埋めた認証情報を含めない", () => {
  const tokenUrl = runScript(gitRepo("https://dummy-token@github.com/o/r.git"))
  expect(JSON.stringify(tokenUrl)).not.toContain("dummy-token")
  expect(tokenUrl.remoteHost).toBe("github.com")
  expect(tokenUrl.repoSlug).toBe("o/r")
  const url = (remote: string) => runScript(gitRepo(remote)).remoteUrl
  expect(
    url("https://x:dummy-secret@a.artifacts.cloudflare.net/git/n/r.git")
  ).toBe("https://a.artifacts.cloudflare.net/git/n/r.git")
  expect(url("https://dummy-token@github.com/o/r.git")).toBe(
    "https://github.com/o/r.git"
  )
  expect(url("ssh://git@gitlab.com/g/r.git")).toBe(
    "ssh://git@gitlab.com/g/r.git"
  )
})

test("子プロセスの標準エラーを出力に含めない", () => {
  const bin = fakeBin({
    glab: '#!/bin/sh\necho "SECRET-TOKEN" >&2\nif [ "$1" = "--version" ]; then echo "glab 1.2.3"; exit 0; fi\nexit 1\n'
  })
  const stdout = JSON.stringify(
    runScript(gitRepo("git@gitlab.com:a/b.git"), [bin])
  )
  expect(stdout).not.toContain("SECRET-TOKEN")
})
