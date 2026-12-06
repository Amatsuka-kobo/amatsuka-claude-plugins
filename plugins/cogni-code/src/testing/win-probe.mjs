// #179 の実測のための、一時のスクリプト。Windows のランナーで動かして、ログを読む。マージの前に消す。
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const out = (label, value) => console.log(`PROBE ${label}: ${JSON.stringify(value)}`)
const attempt = (label, fn) => {
  try {
    out(label, fn())
  } catch (err) {
    out(`${label} !error`, String(err?.message ?? err).split("\n").slice(0, 6).join(" | "))
  }
}
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `probe-${name}-`))

// DLL の探す順。偽物をカレントディレクトリ、本物を PATH に置く。逆も測る
attempt("dll order", () => {
  const where = spawnSync("where", ["python"], { encoding: "utf8" }).stdout.trim().split(/\r?\n/)
  const python = where.find((file) => !/WindowsApps/i.test(file))
  const home = path.dirname(python)
  const dlls = fs.readdirSync(home).filter((name) => /\.dll$/i.test(name))
  const lone = tmp("lone")
  const copy = path.join(lone, "python.exe")
  fs.copyFileSync(python, copy)
  const real = tmp("real")
  const fake = tmp("fake")
  for (const name of dlls) {
    fs.copyFileSync(path.join(home, name), path.join(real, name))
    fs.writeFileSync(path.join(fake, name), "not a dll")
  }
  const run = (cwd, pathEnv) => {
    const r = spawnSync(copy, ["-c", "print('ok')"], {
      cwd,
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, PYTHONHOME: home, PATH: pathEnv }
    })
    return { hex: r.status === null ? null : `0x${(r.status >>> 0).toString(16)}`, out: (r.stdout ?? "").trim() }
  }
  const SYS = "C:\\Windows\\System32"
  return {
    fakeInCwd_realInPath: run(fake, `${real};${SYS}`),
    realInCwd_fakeInPath: run(real, `${fake};${SYS}`),
    fakeInPathFirst_realInPathSecond: run(lone, `${fake};${real};${SYS}`),
    // システムのディレクトリにある DLL と同じ名前の偽物を、カレントディレクトリに置く
    systemDllFakeInCwd: (() => {
      const dir = tmp("sys")
      for (const name of ["version.dll", "kernel32.dll", "ws2_32.dll", "bcrypt.dll"])
        fs.writeFileSync(path.join(dir, name), "not a dll")
      const r = spawnSync(process.execPath, ["-p", "1+1"], { cwd: dir, encoding: "utf8", timeout: 20_000 })
      return { status: r.status, out: (r.stdout ?? "").trim() }
    })()
  }
})

// cmd.exe の1行の長さ。詰め物は、出力しない SET の値にする。行の後ろのコマンドが、印を書く
attempt("cmd long line", () => {
  const dir = tmp("long")
  const results = {}
  for (const length of [8000, 8190, 8191, 8192, 8193, 8300, 9000, 20000]) {
    const mark = path.join(dir, `m${length}.txt`)
    const head = "@set X="
    const tail = `& echo TAIL> "${mark}"`
    const pad = "x".repeat(length - head.length - tail.length)
    const file = path.join(dir, `l${length}.cmd`)
    fs.writeFileSync(file, `${head}${pad}${tail}\r\n@echo NEXT\r\n`)
    const r = spawnSync("cmd.exe", ["/d", "/c", file], { encoding: "utf8", cwd: dir })
    results[length] = {
      status: r.status,
      stdout: (r.stdout ?? "").replace(/x{20,}/g, (m) => `<x*${m.length}>`).trim().slice(-200),
      stderr: (r.stderr ?? "").replace(/x{20,}/g, (m) => `<x*${m.length}>`).trim().slice(0, 300),
      markWritten: fs.existsSync(mark)
    }
  }
  return results
})
