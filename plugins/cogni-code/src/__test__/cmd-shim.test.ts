import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import type { ServerDefinition } from "../config.js"
import { LanguageServer } from "../language-server.js"
import { DEFAULT_TIMINGS } from "../timings.js"
import { shimTarget } from "../windows-command.js"
import { RM } from "./helpers/rm.js"

const ON_CI_WINDOWS = process.platform === "win32" && !!process.env.CI
const dirs: string[] = []
const started: LanguageServer[] = []

afterAll(async () => {
  await Promise.all(started.map((server) => server.stop()))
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

/** 一時ディレクトリに、npm でパッケージを入れる。node_modules/.bin を返す */
function npmInstall(...packages: string[]): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
  )
  dirs.push(dir)
  fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
  execFileSync(
    process.execPath,
    [npmCli, "install", "--no-audit", "--no-fund", ...packages],
    { cwd: dir, stdio: "pipe", timeout: 150000 }
  )
  return path.join(dir, "node_modules", ".bin")
}

// パッケージマネージャーが作る .cmd を、Windows のランナーで作って確かめる。ネットワークを使う
describe.skipIf(!ON_CI_WINDOWS)("パッケージマネージャーが作る .cmd", () => {
  test("pnpm が作る .cmd から、スクリプトを読める", () => {
    const bin = path.resolve("node_modules", ".bin")
    const name = fs.readdirSync(bin).find((entry) => /^tsc\.cmd$/i.test(entry))
    expect(name).toBeDefined()
    const text = fs.readFileSync(path.join(bin, name ?? ""), "utf8")
    expect(shimTarget(text), text).toBe("..\\typescript\\bin\\tsc")
  })

  test("npm が作る .cmd から、スクリプトを読める。.cmd は、そのままでは起動できない", () => {
    const bin = npmInstall("semver")
    const shim = path.join(bin, "semver.cmd")
    const text = fs.readFileSync(shim, "utf8")
    expect(shimTarget(text), text).toBe("..\\semver\\bin\\semver.js")
    expect(() => execFileSync(shim, ["1.2.3"])).toThrow(/EINVAL/)
  }, 180000)

  test("npm で入れた実物の言語サーバーを、名前だけのコマンドで起動して、止める", async () => {
    // TypeScript 7 は tsserver.js を持たず、typescript-language-server が使えない
    const bin = npmInstall("typescript-language-server", "typescript@5")
    // 言語サーバーは、ワークスペースの node_modules から TypeScript を探す
    const root = path.dirname(path.dirname(bin))
    const definition: ServerDefinition = {
      name: "typescript",
      command: "typescript-language-server",
      args: ["--stdio"],
      extensionToLanguage: { ".ts": "typescript" },
      env: { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) },
      source: "user"
    }
    const server = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      { preferLocalBin: false }
    )
    started.push(server)
    expect(server.hasExited).toBe(false)
    expect(server.capabilities.hoverProvider).toBeTruthy()
    await server.stop()
    expect(server.hasExited).toBe(true)
  }, 240000)
})
