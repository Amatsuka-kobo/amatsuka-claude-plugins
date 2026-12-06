// #179 の実測のための、一時のスクリプト。Windows のランナーで動かして、ログを読む。マージの前に消す。
import { spawnSync } from "node:child_process"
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

// DLL を、カレントディレクトリからも探すか。python.exe を、python3xx.dll と離して置く
attempt("dll search", () => {
  const where = spawnSync("where", ["python"], { encoding: "utf8" }).stdout.trim().split(/\r?\n/)
  const python = where.find((file) => !/WindowsApps/i.test(file))
  const home = path.dirname(python)
  const dlls = fs.readdirSync(home).filter((name) => /\.dll$/i.test(name))
  const lone = tmp("lone")
  const copy = path.join(lone, "python.exe")
  fs.copyFileSync(python, copy)
  const env = { ...process.env, PYTHONHOME: home, PATH: "C:\\Windows\\System32" }
  const run = (cwd, extraEnv = {}) => {
    const r = spawnSync(copy, ["-c", "import sys; print(sys.version_info[:2])"], {
      cwd,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...env, ...extraEnv }
    })
    return { status: r.status, hex: r.status === null ? null : `0x${(r.status >>> 0).toString(16)}`, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim().slice(0, 200) }
  }
  const results = { python, dlls, alone: run(lone) }
  // DLL を、カレントディレクトリ(ワークスペースのルートに当たる)に置く
  const root = tmp("dllroot")
  for (const name of dlls) fs.copyFileSync(path.join(home, name), path.join(root, name))
  results.dllInCwd = run(root)
  results.dllInPath = run(lone, { PATH: `${root};C:\\Windows\\System32` })
  // 偽の DLL(中身が実行ファイルでない)を置いたとき、読み込もうとするか
  const fake = tmp("fakeroot")
  for (const name of dlls) fs.writeFileSync(path.join(fake, name), "not a dll")
  results.fakeDllInCwd = run(fake)
  // 実行ファイルの隣に本物があるとき、カレントディレクトリの偽物を読むか
  const full = tmp("full")
  fs.copyFileSync(python, path.join(full, "python.exe"))
  for (const name of dlls) fs.copyFileSync(path.join(home, name), path.join(full, name))
  const r = spawnSync(path.join(full, "python.exe"), ["-c", "print('ok')"], { cwd: fake, encoding: "utf8", timeout: 20_000, env })
  results.realNextToExeFakeInCwd = { status: r.status, out: (r.stdout ?? "").trim() }
  return results
})
