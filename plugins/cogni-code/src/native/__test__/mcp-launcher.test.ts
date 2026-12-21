import { afterAll, describe, expect, it } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { buildLauncher } from "../build-launcher"

const here = dirname(fileURLToPath(import.meta.url))
const source = join(here, "..", "mcp-launcher.c")
const installed = join(here, "..", "..", "..", "bin", "cogni-code-mcp.exe")

const hasZig = (() => {
  try {
    execFileSync("zig", ["version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
})()

const sha256 = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex")

describe("mcp-launcher.c", () => {
  const c = readFileSync(source, "utf8")

  it("値の比較に言語の規則を使う lstrcmpW を呼ばない", () => {
    expect(c).not.toMatch(/lstrcmpi?W\s*\(/)
  })

  it("標準入出力を明示的に渡し、CREATE_SUSPENDED で起動してから Job に入れる", () => {
    expect(c).toContain("STARTF_USESTDHANDLES")
    expect(c).toContain("CREATE_SUSPENDED")
    expect(c.indexOf("AssignProcessToJobObject")).toBeLessThan(
      c.indexOf("ResumeThread")
    )
  })

  it("実行環境ごとの引数と起動するファイルが取り決めどおり", () => {
    expect(c).toContain("--config=NUL --no-env-file")
    expect(c).toContain("run -A --no-config")
    expect(c).toContain("..\\\\dist\\\\server.mjs")
  })

  it("エラーメッセージが取り決めどおり", () => {
    expect(c).toContain("AMATSUKA_JS_RUNTIME must be node, bun or deno (got: ")
    expect(c).toContain("Set one of them, or unset it to use node.")
  })
})

// CI(LAUNCHERS_REQUIRE_ALL_RUNTIMES=1)では zig が無ければ飛ばさずに失敗させる
describe.skipIf(!hasZig && process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
  "bin/cogni-code-mcp.exe",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-launcher-"))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    it("ソースから作り直した sha256 が置いてある .exe と一致する", () => {
      const out = join(dir, "rebuilt.exe")
      buildLauncher(source, out)
      expect(sha256(out)).toBe(sha256(installed))
    }, 60_000)
  }
)
