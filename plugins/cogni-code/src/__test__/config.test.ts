import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import {
  BUILTIN_SERVERS,
  ConfigError,
  type ConfigLocations,
  languageIdOf,
  configLocations as rawConfigLocations,
  resolveCandidates,
  UnsupportedExtensionError
} from "../config.js"

/** trusted を省いたら true で呼ぶ、テスト用の入口 */
const configLocations = (
  root: string,
  mainWorktree: string,
  env: NodeJS.ProcessEnv,
  trusted = true
) => rawConfigLocations(root, mainWorktree, env, trusted)

let tmp: string
let root: string
let main: string
let userDir: string
let locations: ConfigLocations

beforeEach(async () => {
  tmp = await realpath(await mkdtemp(join(tmpdir(), "cogni-config-")))
  root = join(tmp, "root")
  main = join(tmp, "main")
  userDir = join(tmp, "user")
  for (const d of [root, main, userDir])
    await mkdir(join(d, ".claude"), { recursive: true })
  locations = configLocations(root, main, { CLAUDE_CONFIG_DIR: userDir })
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

/** 設定ファイルを書く */
async function write(path: string, body: unknown): Promise<void> {
  await writeFile(path, typeof body === "string" ? body : JSON.stringify(body))
}

/** .ts を持つ最小のサーバー定義を lspServers 形式で作る */
function tsServers(...names: string[]): unknown {
  const lspServers: Record<string, unknown> = {}
  for (const n of names)
    lspServers[n] = { command: n, extensionToLanguage: { ".ts": "typescript" } }
  return { lspServers }
}

const names = (defs: { name: string }[]) => defs.map((d) => d.name)

describe("内蔵の対応表", () => {
  test("内蔵の対応表は19件で、先頭が tsc・typescript・vtsls の順", () => {
    expect(BUILTIN_SERVERS).toHaveLength(19)
    expect(BUILTIN_SERVERS.slice(0, 3).map((d) => d.name)).toEqual([
      "tsc",
      "typescript",
      "vtsls"
    ])
  })

  test(".ts の候補は tsc, typescript, vtsls の順", async () => {
    const c = await resolveCandidates(join(root, "a.ts"), locations)
    expect(names(c)).toEqual(["tsc", "typescript", "vtsls"])
  })

  test(".scss の languageId は scss、.jsonc は jsonc、.h は c、.H は cpp", async () => {
    const id = async (f: string) =>
      languageIdOf((await resolveCandidates(f, locations))[0], f)
    expect(await id("a.scss")).toBe("scss")
    expect(await id("a.jsonc")).toBe("jsonc")
    expect(await id("a.h")).toBe("c")
    expect(await id("a.H")).toBe("cpp")
  })

  test("設定ファイルが無くても内蔵の対応表で動く", async () => {
    const c = await resolveCandidates("x.go", locations)
    expect(names(c)).toEqual(["gopls"])
  })

  test("対応表に無い拡張子は UnsupportedExtensionError で、supported に一覧が入る", async () => {
    const err = await resolveCandidates("a.zzz", locations).catch((e) => e)
    expect(err).toBeInstanceOf(UnsupportedExtensionError)
    expect(err.extension).toBe(".zzz")
    expect(err.supported).toContain(".ts")
    expect(err.supported).toContain(".H")
  })
})

describe("設定ファイルの合成", () => {
  test("ユーザーの設定の同名のサーバーは、内蔵の定義を丸ごと置き換える", async () => {
    await write(join(userDir, "cogni-code.json"), {
      lspServers: {
        typescript: { command: "my-ts", extensionToLanguage: { ".ts": "ts" } }
      }
    })
    const c = await resolveCandidates("a.ts", locations)
    const def = c.find((d) => d.name === "typescript")
    expect(def?.command).toBe("my-ts")
    expect(def?.args).toEqual([])
    expect(def?.extensionToLanguage).toEqual({ ".ts": "ts" })
  })

  test("候補の順は、個人用・プロジェクト・ユーザー・内蔵", async () => {
    await write(join(root, ".claude/cogni-code.local.json"), tsServers("local"))
    await write(join(root, ".claude/cogni-code.json"), tsServers("project"))
    await write(join(userDir, "cogni-code.json"), tsServers("user"))
    const c = await resolveCandidates("a.ts", locations)
    expect(names(c)).toEqual([
      "local",
      "project",
      "user",
      "tsc",
      "typescript",
      "vtsls"
    ])
  })

  test("同名は優先の高い設定で置き換わり、候補の位置も優先の高い方になる", async () => {
    await write(
      join(root, ".claude/cogni-code.local.json"),
      tsServers("other", "vtsls")
    )
    await write(join(userDir, "cogni-code.json"), tsServers("vtsls", "user"))
    const c = await resolveCandidates("a.ts", locations)
    expect(names(c)).toEqual(["other", "vtsls", "user", "tsc", "typescript"])
    // 個人用の定義(args なし)に置き換わっている
    expect(c[1].command).toBe("vtsls")
    expect(c[1].args).toEqual([])
  })

  test("ルートに個人用の設定が無ければ、メインの worktree のものを読む", async () => {
    await write(
      join(main, ".claude/cogni-code.local.json"),
      tsServers("from-main")
    )
    const c = await resolveCandidates("a.ts", locations)
    expect(c[0].name).toBe("from-main")
  })

  test("ルートに個人用の設定があれば、メインの worktree のものは読まない", async () => {
    await write(
      join(root, ".claude/cogni-code.local.json"),
      tsServers("from-root")
    )
    await write(
      join(main, ".claude/cogni-code.local.json"),
      tsServers("from-main")
    )
    const c = await resolveCandidates("a.ts", locations)
    expect(names(c)).toContain("from-root")
    expect(names(c)).not.toContain("from-main")
  })

  test("CLAUDE_CONFIG_DIR があれば、そのディレクトリの cogni-code.json を読む", async () => {
    await write(join(userDir, "cogni-code.json"), tsServers("user"))
    expect(locations.user).toBe(join(userDir, "cogni-code.json"))
    const c = await resolveCandidates("a.ts", locations)
    expect(c[0].name).toBe("user")
  })

  test("CLAUDE_CONFIG_DIR が無ければ、ホームの .claude/cogni-code.json を user に返す", () => {
    const l = configLocations(root, main, {})
    expect(l.user).toBe(join(homedir(), ".claude", "cogni-code.json"))
    expect(l.project).toBe(join(root, ".claude", "cogni-code.json"))
    expect(l.projectLocal).toEqual([
      join(root, ".claude", "cogni-code.local.json"),
      join(main, ".claude", "cogni-code.local.json")
    ])
  })

  test("表に無いキーは読み飛ばす", async () => {
    await write(join(root, ".claude/cogni-code.json"), {
      lspServers: {
        x: {
          command: "x",
          extensionToLanguage: { ".ts": "typescript" },
          transport: "stdio",
          maxRestarts: 3
        }
      }
    })
    const c = await resolveCandidates("a.ts", locations)
    expect(c[0].name).toBe("x")
    expect(c[0]).not.toHaveProperty("transport")
    expect(c[0]).not.toHaveProperty("maxRestarts")
  })

  test("任意のキーは定義に引き継がれる", async () => {
    await write(join(root, ".claude/cogni-code.json"), {
      lspServers: {
        x: {
          command: "x",
          args: ["--a"],
          extensionToLanguage: { ".ts": "typescript" },
          env: { A: "1" },
          initializationOptions: { k: 1 },
          settings: { s: 2 },
          startupTimeout: 5000
        }
      }
    })
    const [d] = await resolveCandidates("a.ts", locations)
    expect(d).toEqual({
      name: "x",
      command: "x",
      args: ["--a"],
      extensionToLanguage: { ".ts": "typescript" },
      env: { A: "1" },
      initializationOptions: { k: 1 },
      settings: { s: 2 },
      startupTimeout: 5000
    })
  })
})

describe("設定ファイルの検証", () => {
  const bad = async (
    body: unknown,
    file = join(root, ".claude/cogni-code.json")
  ) => {
    await write(file, body)
    const err = await resolveCandidates("a.ts", locations).catch((e) => e)
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.path).toBe(file)
    expect(err.message).toContain(file)
    await rm(file)
  }

  test("読めない JSON は ConfigError で、path がそのファイルを指す", async () => {
    await bad("{ not json")
    await bad("{ not json", join(userDir, "cogni-code.json"))
  })

  test("lspServers が無い・command が無い・extensionToLanguage が空は ConfigError", async () => {
    await bad({})
    await bad({
      lspServers: { x: { extensionToLanguage: { ".ts": "typescript" } } }
    })
    await bad({ lspServers: { x: { command: "x", extensionToLanguage: {} } } })
    await bad({ lspServers: { x: { command: "x" } } })
  })

  test("'.' で始まらない拡張子と、文字列の配列でない args は ConfigError", async () => {
    await bad({
      lspServers: {
        x: { command: "x", extensionToLanguage: { ts: "typescript" } }
      }
    })
    await bad({
      lspServers: {
        x: {
          command: "x",
          args: [1],
          extensionToLanguage: { ".ts": "typescript" }
        }
      }
    })
    await bad({
      lspServers: {
        x: {
          command: "x",
          args: "--stdio",
          extensionToLanguage: { ".ts": "typescript" }
        }
      }
    })
  })
})

test("project を持たない locations では、プロジェクトの設定を読まない", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cogni-cfg-untrusted-"))
  try {
    const locations = configLocations(
      dir,
      dir,
      { CLAUDE_CONFIG_DIR: dir },
      false
    )
    expect(locations.projectLocal).toEqual([])
    expect(locations.project).toBeUndefined()
    expect(locations.user).toBe(join(dir, "cogni-code.json"))
    const candidates = await resolveCandidates(join(dir, "a.ts"), locations)
    expect(candidates.map((c) => c.name)).toEqual([
      "tsc",
      "typescript",
      "vtsls"
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
