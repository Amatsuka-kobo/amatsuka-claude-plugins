import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { RM } from "./helpers/rm.js"

const ON_CI_WINDOWS = process.platform === "win32" && !!process.env.CI
const dirs: string[] = []

afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, RM)
})

/** npm の本体。npm.cmd は、spawn で起動できない */
const npmCli = path.join(
  path.dirname(process.execPath),
  "node_modules",
  "npm",
  "bin",
  "npm-cli.js"
)

// パッケージマネージャーが作る .cmd の中身を、Windows のランナーで実測する
describe.skipIf(!ON_CI_WINDOWS)("パッケージマネージャーの .cmd の実測", () => {
  test("pnpm が作る .cmd", () => {
    const bin = path.resolve("node_modules", ".bin")
    const name = fs.readdirSync(bin).find((entry) => /^tsc\.cmd$/i.test(entry))
    expect(name).toBeDefined()
    console.info(
      `[pnpm shim] ${name}\n${fs.readFileSync(path.join(bin, name ?? ""), "utf8")}\n[end]`
    )
  })

  test("npm が作る .cmd", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
    dirs.push(dir)
    fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
    execFileSync(
      process.execPath,
      [npmCli, "install", "--no-audit", "--no-fund", "semver"],
      { cwd: dir, stdio: "pipe", timeout: 100000 }
    )
    const bin = path.join(dir, "node_modules", ".bin")
    console.info(`[npm bin] ${fs.readdirSync(bin).join(" ")}`)
    console.info(
      `[npm shim]\n${fs.readFileSync(path.join(bin, "semver.cmd"), "utf8")}\n[end]`
    )
    // そのまま起動できるかも、記録する
    for (const [label, run] of [
      [
        "spawn .cmd",
        () => execFileSync(path.join(bin, "semver.cmd"), ["1.2.3"])
      ],
      ["spawn 名前", () => execFileSync("semver", ["1.2.3"], { cwd: bin })]
    ] as const) {
      try {
        console.info(`[${label}] ok ${String(run()).trim()}`)
      } catch (err) {
        console.info(`[${label}] ${(err as NodeJS.ErrnoException).code}`)
      }
    }
  }, 120000)
})
