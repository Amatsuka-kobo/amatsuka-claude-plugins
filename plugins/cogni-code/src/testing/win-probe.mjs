// #179 の実測のための、一時のスクリプト。Windows のランナーで動かして、ログを読む。マージの前に消す。
import { execFileSync, spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const out = (label, value) =>
  console.log(`PROBE ${label}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
const attempt = (label, fn) => {
  try {
    out(label, fn())
  } catch (err) {
    out(`${label} !error`, String(err?.message ?? err).split("\n").slice(0, 6).join(" | "))
  }
}
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `probe-${name}-`))
const sh = (cwd, command, extraEnv = {}) =>
  spawnSync(command, {
    cwd,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    timeout: 240_000
  })
const brief = (r) => ({
  status: r.status,
  stdout: (r.stdout ?? "").trim().slice(-600),
  stderr: (r.stderr ?? "").trim().slice(-400)
})

out("platform", { platform: process.platform, node: process.version, exec: process.execPath })

// 1. yarn と pnpm と npm が作る .cmd の形
const shims = (dir) =>
  Object.fromEntries(
    fs
      .readdirSync(path.join(dir, "node_modules", ".bin"))
      .filter((name) => /^(typescript-language-server|pyright-langserver)(\.cmd)?$/.test(name))
      .map((name) => [name, fs.readFileSync(path.join(dir, "node_modules", ".bin", name), "utf8")])
  )
const pkg = '{"name":"probe","version":"1.0.0","private":true}'
for (const [name, install] of [
  ["yarn1", "npx -y yarn@1.22.22 add typescript-language-server@4 typescript@5 pyright"],
  ["yarn4", "npx -y @yarnpkg/cli-dist@4 add typescript-language-server@4 typescript@5 pyright"],
  ["pnpm", "pnpm add typescript-language-server@4 typescript@5 pyright"],
  ["npm", "npm install typescript-language-server@4 typescript@5 pyright"]
]) {
  const dir = tmp(name)
  fs.writeFileSync(path.join(dir, "package.json"), pkg)
  if (name === "yarn4") {
    fs.writeFileSync(path.join(dir, ".yarnrc.yml"), "nodeLinker: node-modules\n")
    fs.writeFileSync(path.join(dir, "yarn.lock"), "")
  }
  // pnpm は、ワークスペースの外として扱わせる
  if (name === "pnpm") fs.writeFileSync(path.join(dir, "pnpm-workspace.yaml"), "packages: []\n")
  const r = sh(dir, install)
  out(`shim ${name} install`, brief(r))
  attempt(`shim ${name} files`, () => shims(dir))
  out(`shim ${name} dir`, dir)
}

// 2. アプリ実行エイリアス
attempt("alias dir", () => {
  const dir = path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps")
  return fs.readdirSync(dir).map((name) => {
    const file = path.join(dir, name)
    const row = { name }
    for (const [key, fn] of [
      ["statIsFile", () => fs.statSync(file).isFile()],
      ["lstat", () => {
        const s = fs.lstatSync(file)
        return { file: s.isFile(), link: s.isSymbolicLink(), size: s.size }
      }],
      ["readlink", () => fs.readlinkSync(file)],
      ["open", () => fs.closeSync(fs.openSync(file, "r")) ?? "ok"]
    ]) {
      try {
        row[key] = fn()
      } catch (err) {
        row[key] = `!${err.code}`
      }
    }
    return row
  })
})
attempt("where python", () => brief(sh(os.tmpdir(), "where python & where python3 & where winget")))

// 3. パスのコマンドが、どこから探されるか。node.exe を、印の付いた名前で置いて、起動する
attempt("path forms", () => {
  const root = tmp("root")
  const drive = root.slice(0, 2)
  const mark = (file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.copyFileSync(process.execPath, file)
    return file
  }
  mark(path.join(root, "bin", "ra.exe"))
  mark(path.join(root, "ra.exe"))
  const toolsAtDriveRoot = `${drive}\\probe-tools-${process.pid}`
  mark(path.join(toolsAtDriveRoot, "ra.exe"))
  const parentCwd = tmp("parent")
  mark(path.join(parentCwd, "bin", "ra.exe"))
  mark(path.join(parentCwd, "ra.exe"))
  const results = {}
  for (const command of [
    "bin\\ra.exe",
    ".\\ra.exe",
    "ra.exe",
    `${drive}ra.exe`,
    `${drive}bin\\ra.exe`,
    `\\probe-tools-${process.pid}\\ra.exe`,
    "1:\\ra.exe",
    "bin\\.. \\ra.exe",
    "bin\\..\\ra.exe",
    "ra.exe.",
    "ra.exe ",
    "bin\\ra.exe. "
  ]) {
    const r = spawnSync(command, ["-p", "process.execPath"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: "C:\\Windows\\System32" }
    })
    results[command] = r.error ? `!${r.error.code}` : (r.stdout ?? "").trim().replace(root, "<root>").replace(parentCwd, "<parent>")
  }
  // 親のカレントディレクトリが、子と違うとき
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const {spawnSync}=require("child_process");for(const c of ["bin\\\\ra.exe","ra.exe"]){const r=spawnSync(c,["-p","process.execPath"],{cwd:${JSON.stringify(root)},encoding:"utf8",env:{...process.env,PATH:"C:\\\\Windows\\\\System32"}});console.log(c,r.error?("!"+r.error.code):r.stdout.trim())}`
    ],
    { cwd: parentCwd, encoding: "utf8" }
  )
  results.fromOtherParent = (child.stdout ?? "").trim().replaceAll(root, "<root>").replaceAll(parentCwd, "<parent>").split("\n")
  // 開く前の畳み方
  results.stat = Object.fromEntries(
    ["ra.exe.", "ra.exe ", "ra.exe. .", "bin\\.. \\ra.exe", "bin.\\ra.exe", "bin \\ra.exe"].map((name) => {
      try {
        return [name, fs.statSync(path.join(root, name)).isFile()]
      } catch (err) {
        return [name, `!${err.code}`]
      }
    })
  )
  results.rawJoin = (() => {
    try {
      return fs.statSync(`${root}\\bin\\.. \\ra.exe`).isFile()
    } catch (err) {
      return `!${err.code}`
    }
  })()
  return results
})

// 4. DLL を、カレントディレクトリからも探すか。git の実行ファイルを、DLL と離して置く
attempt("dll search", () => {
  const where = sh(os.tmpdir(), "where git").stdout.trim().split(/\r?\n/)[0]
  const gitRoot = path.resolve(path.dirname(where), "..")
  const candidates = []
  for (const dir of ["mingw64\\bin", "usr\\bin", "mingw64\\libexec\\git-core"]) {
    const full = path.join(gitRoot, dir)
    if (!fs.existsSync(full)) continue
    for (const name of fs.readdirSync(full)) if (/\.exe$/i.test(name)) candidates.push(path.join(full, name))
  }
  const results = { gitRoot, tried: [] }
  for (const exe of candidates.slice(0, 400)) {
    // DLL と離すと起動に失敗する実行ファイルを探す
    const lone = tmp("lone")
    const copy = path.join(lone, path.basename(exe))
    fs.copyFileSync(exe, copy)
    const alone = spawnSync(copy, ["--version"], { cwd: lone, encoding: "utf8", timeout: 10_000 })
    // 0xC0000135 は、DLL が見つからない
    if (alone.status !== 3221225781) continue
    const root = tmp("dllroot")
    for (const name of fs.readdirSync(path.dirname(exe)))
      if (/\.dll$/i.test(name)) fs.copyFileSync(path.join(path.dirname(exe), name), path.join(root, name))
    const withCwd = spawnSync(copy, ["--version"], { cwd: root, encoding: "utf8", timeout: 10_000 })
    const viaPath = spawnSync(copy, ["--version"], {
      cwd: lone,
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, PATH: `${root};C:\\Windows\\System32` }
    })
    results.tried.push({
      exe: path.basename(exe),
      alone: alone.status,
      dllInCwd: { status: withCwd.status, out: (withCwd.stdout ?? "").trim().slice(0, 60) },
      dllInPath: { status: viaPath.status, out: (viaPath.stdout ?? "").trim().slice(0, 60) }
    })
    if (results.tried.length >= 3) break
  }
  return results
})

// 5. cmd.exe の動き
attempt("cmd ctrl-z", () => {
  const dir = tmp("cmd")
  fs.writeFileSync(path.join(dir, "z.cmd"), "@echo one\x1a@echo two\r\n@echo three\r\n")
  fs.writeFileSync(path.join(dir, "z2.cmd"), "@echo one\r\n\x1a@echo two\r\n")
  return {
    inline: brief(spawnSync("cmd.exe", ["/d", "/c", path.join(dir, "z.cmd")], { encoding: "utf8" })),
    lineStart: brief(spawnSync("cmd.exe", ["/d", "/c", path.join(dir, "z2.cmd")], { encoding: "utf8" }))
  }
})
attempt("cmd long line", () => {
  const dir = tmp("long")
  const results = {}
  for (const length of [8000, 8190, 8191, 8192, 9000]) {
    const head = "@echo "
    const tail = "& echo TAIL"
    const pad = "x".repeat(length - head.length - tail.length)
    const file = path.join(dir, `l${length}.cmd`)
    fs.writeFileSync(file, `${head}${pad}${tail}\r\n@echo NEXT\r\n`)
    const r = spawnSync("cmd.exe", ["/d", "/c", file], { encoding: "utf8" })
    results[length] = {
      status: r.status,
      stdout: (r.stdout ?? "").replace(/x{20,}/g, (m) => `<x*${m.length}>`).trim().slice(-200),
      stderr: (r.stderr ?? "").trim().slice(0, 200)
    }
  }
  return results
})

// 6. Node.js が終了したとき、子プロセスが残るか
attempt("orphan", () => {
  const marker = path.join(tmp("orphan"), "pid")
  const parent = spawnSync(
    process.execPath,
    [
      "-e",
      `const {spawn}=require("child_process");const c=spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:"ignore"});require("fs").writeFileSync(${JSON.stringify(marker)},String(c.pid));setTimeout(()=>process.exit(0),300)`
    ],
    { encoding: "utf8" }
  )
  const pid = Number(fs.readFileSync(marker, "utf8"))
  const alive = () => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const after = alive()
  if (after) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"])
  return { parentStatus: parent.status, childAliveAfterParentExit: after }
})
attempt("orphan killed parent", () => {
  const marker = path.join(tmp("orphan2"), "pid")
  const parent = spawn(
    process.execPath,
    [
      "-e",
      `const {spawn}=require("child_process");const c=spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:"ignore"});require("fs").writeFileSync(${JSON.stringify(marker)},String(c.pid));setTimeout(()=>{},60000)`
    ],
    { stdio: "ignore" }
  )
  const until = Date.now() + 10_000
  while (!fs.existsSync(marker) && Date.now() < until) spawnSync(process.execPath, ["-e", "0"])
  const pid = Number(fs.readFileSync(marker, "utf8"))
  parent.kill()
  spawnSync(process.execPath, ["-e", "setTimeout(()=>{},500)"])
  let alive = true
  try {
    process.kill(pid, 0)
  } catch {
    alive = false
  }
  if (alive) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"])
  return { childAliveAfterParentKilled: alive }
})
