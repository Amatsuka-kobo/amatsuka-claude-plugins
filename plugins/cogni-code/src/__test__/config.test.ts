import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile
} from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import {
  BUILTIN_SERVERS,
  ConfigError,
  type ConfigLocations,
  canonicalDefinition,
  languageIdOf,
  needsApproval,
  configLocations as rawConfigLocations,
  resolveCandidates as resolveAll,
  type ServerDefinition,
  UnsupportedExtensionError,
  unreadableNote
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

/** 候補だけを取り出す */
const resolveCandidates = async (file: string, l: ConfigLocations) =>
  (await resolveAll(file, l)).candidates

const names = (defs: { name: string }[]) => defs.map((d) => d.name)

describe("内蔵の対応表", () => {
  test("内蔵の対応表は18件で、先頭が tsc・typescript・vtsls の順", () => {
    expect(BUILTIN_SERVERS).toHaveLength(18)
    expect(BUILTIN_SERVERS.slice(0, 3).map((d) => d.name)).toEqual([
      "tsc",
      "typescript",
      "vtsls"
    ])
  })

  // vscode-markdown-language-server は、VS Code 専用の要求をクライアントへ送るので、載せない
  test(".md は、内蔵の対応表に候補が無い", async () => {
    await expect(
      resolveCandidates(join(root, "a.md"), locations)
    ).rejects.toThrow('拡張子 ".md" に対応する言語サーバーが無い')
  })

  // 設定の問い合わせに null を返すと、CSS の検証が言語サーバーの中で例外になり、誤りのあるファイルに空の診断が返る
  test("css と html は、CSS の検証が動くように、既定の settings を持つ", () => {
    const settingsOf = (name: string) =>
      BUILTIN_SERVERS.find((d) => d.name === name)?.settings
    expect(settingsOf("css")).toEqual({
      css: { validate: true },
      scss: { validate: true },
      less: { validate: true }
    })
    expect(settingsOf("html")).toEqual({ css: { validate: true } })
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
  test("サーバー定義に source と sourcePath が付く", async () => {
    const localPath = join(root, ".claude/cogni-code.local.json")
    const projectPath = join(root, ".claude/cogni-code.json")
    const userPath = join(userDir, "cogni-code.json")
    await write(localPath, tsServers("l"))
    await write(projectPath, tsServers("p"))
    await write(userPath, tsServers("u"))
    const c = await resolveCandidates("a.ts", locations)
    expect(c.slice(0, 4).map((d) => [d.name, d.source, d.sourcePath])).toEqual([
      ["l", "projectLocal", localPath],
      ["p", "project", projectPath],
      ["u", "user", userPath],
      ["tsc", "builtin", undefined]
    ])
  })

  test("同じ名前の定義は置き換えず、優先の順にすべて返す", async () => {
    const py = {
      lspServers: {
        pyright: { command: "my-py", extensionToLanguage: { ".py": "python" } }
      }
    }
    await write(join(root, ".claude/cogni-code.local.json"), py)
    await write(join(root, ".claude/cogni-code.json"), py)
    await write(join(userDir, "cogni-code.json"), py)
    const c = await resolveCandidates("a.py", locations)
    expect(names(c)).toEqual(["pyright", "pyright", "pyright", "pyright"])
    expect(c.map((d) => d.source)).toEqual([
      "projectLocal",
      "project",
      "user",
      "builtin"
    ])
    expect(c.map((d) => d.command)).toEqual([
      "my-py",
      "my-py",
      "my-py",
      "pyright-langserver"
    ])
  })

  test(".ts の候補は、プロジェクトの設定が typescript を持つとき、その定義・tsc・typescript・vtsls の順", async () => {
    await write(join(root, ".claude/cogni-code.json"), tsServers("typescript"))
    const c = await resolveCandidates("a.ts", locations)
    expect(names(c)).toEqual(["typescript", "tsc", "typescript", "vtsls"])
    expect(c.map((d) => d.source)).toEqual([
      "project",
      "builtin",
      "builtin",
      "builtin"
    ])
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

  test("ルートに個人用の設定が無ければ、メインの worktree のものを読む", async () => {
    await write(
      join(main, ".claude/cogni-code.local.json"),
      tsServers("from-main")
    )
    const c = await resolveCandidates("a.ts", locations)
    expect(c[0].name).toBe("from-main")
    expect(c[0].sourcePath).toBe(join(main, ".claude/cogni-code.local.json"))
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
    const path = join(root, ".claude/cogni-code.json")
    await write(path, {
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
      startupTimeout: 5000,
      source: "project",
      sourcePath: path
    })
  })
})

describe("壊れた設定", () => {
  test("壊れたプロジェクトの設定は読み飛ばし、unreadableConfigs に path と reason を返す", async () => {
    const path = join(root, ".claude/cogni-code.json")
    await write(join(userDir, "cogni-code.json"), tsServers("user"))
    for (const body of ["{ not json", { lspServers: { x: {} } }]) {
      await write(path, body)
      const r = await resolveAll("a.ts", locations)
      expect(names(r.candidates)).toEqual([
        "user",
        "tsc",
        "typescript",
        "vtsls"
      ])
      expect(r.unreadableConfigs).toHaveLength(1)
      expect(r.unreadableConfigs[0].path).toBe(path)
      expect(r.unreadableConfigs[0].reason).not.toBe("")
    }
  })

  test("壊れた個人用の設定も読み飛ばし、メインの worktree のものには進まない", async () => {
    const path = join(root, ".claude/cogni-code.local.json")
    await write(path, "{ not json")
    await write(
      join(main, ".claude/cogni-code.local.json"),
      tsServers("from-main")
    )
    const r = await resolveAll("a.ts", locations)
    expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
    expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
  })

  test("BOM で始まる設定ファイルも、読める", async () => {
    // Windows のエディタは、UTF-8 のファイルの先頭に、BOM を付けることがある
    const path = join(userDir, "cogni-code.json")
    await write(path, `\ufeff${JSON.stringify(tsServers("bom"))}`)
    expect(names(await resolveCandidates("a.ts", locations))).toContain("bom")
  })

  test("__proto__ という名前のサーバー定義は、黙って消さずに、ConfigError にする", async () => {
    const path = join(userDir, "cogni-code.json")
    await write(
      path,
      '{"lspServers":{"__proto__":{"command":"x","extensionToLanguage":{".ts":"typescript"}}}}'
    )
    const err = await resolveAll("a.ts", locations).catch((e) => e)
    expect(err).toBeInstanceOf(ConfigError)
    expect(String(err.message)).toContain("__proto__")
  })

  test("startupTimeout が、タイマーの上限を超えるなら、ConfigError にする", async () => {
    // setTimeout は、2の31乗ミリ秒以上を、1ミリ秒として扱う
    const path = join(userDir, "cogni-code.json")
    const config = (startupTimeout: number) => ({
      lspServers: {
        slow: {
          command: "slow",
          extensionToLanguage: { ".ts": "typescript" },
          startupTimeout
        }
      }
    })
    await write(path, config(2 ** 31))
    expect(await resolveAll("a.ts", locations).catch((e) => e)).toBeInstanceOf(
      ConfigError
    )
    await write(path, config(2 ** 31 - 1))
    expect(names(await resolveCandidates("a.ts", locations))).toContain("slow")
  })

  test("壊れたユーザーの設定は ConfigError のまま", async () => {
    const path = join(userDir, "cogni-code.json")
    await write(path, "{ not json")
    const err = await resolveAll("a.ts", locations).catch((e) => e)
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.path).toBe(path)
  })

  test("候補が無く、読み飛ばした設定があれば、UnsupportedExtensionError の unreadableConfigs と文面に載る", async () => {
    const path = join(root, ".claude/cogni-code.json")
    await write(path, "{ not json")
    const err = await resolveAll("a.zzz", locations).catch((e) => e)
    expect(err).toBeInstanceOf(UnsupportedExtensionError)
    expect(err.unreadableConfigs.map((u: { path: string }) => u.path)).toEqual([
      path
    ])
    expect(err.message).toContain(JSON.stringify(path))
  })

  // Windows には、FIFO が無い
  test.skipIf(process.platform === "win32")(
    "プロジェクトの設定が FIFO へのリンクなら、読まずに読み飛ばす",
    async () => {
      const fifo = join(tmp, "fifo")
      execFileSync("mkfifo", [fifo])
      const path = join(root, ".claude/cogni-code.json")
      await symlink(fifo, path)
      const began = performance.now()
      const r = await resolveAll("a.ts", locations)
      // FIFO を読むと、書き手が現れるまで止まる。止まらずに返ることを見る。秒の単位の余裕を持たせる
      expect(performance.now() - began).toBeLessThan(10_000)
      expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
      expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
    }
  )

  test("通常のファイルへのリンクの設定は読む", async () => {
    const real = join(tmp, "real.json")
    await write(real, tsServers("linked"))
    await symlink(real, join(userDir, "cogni-code.json"))
    const c = await resolveCandidates("a.ts", locations)
    expect(c[0].name).toBe("linked")
  })

  test("1MiB を超える設定は読み飛ばす", async () => {
    const path = join(root, ".claude/cogni-code.json")
    await write(path, {
      lspServers: {
        x: {
          command: "x",
          extensionToLanguage: { ".ts": "typescript" },
          settings: "a".repeat(1024 * 1024)
        }
      }
    })
    const r = await resolveAll("a.ts", locations)
    expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
    expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
  })

  /** settings が depth 階層の入れ子の配列である、プロジェクトの設定を書く */
  const writeNested = async (depth: number): Promise<string> => {
    const path = join(root, ".claude/cogni-code.json")
    const nested = `${"[".repeat(depth)}${"]".repeat(depth)}`
    await write(
      path,
      `{"lspServers":{"x":{"command":"x","extensionToLanguage":{".ts":"typescript"},"settings":${nested}}}}`
    )
    return path
  }

  test("入れ子が64階層までの定義は読み、65階層からは設定を読み飛ばす", async () => {
    await writeNested(64)
    const ok = await resolveAll("a.ts", locations)
    expect(ok.candidates[0].name).toBe("x")
    expect(ok.unreadableConfigs).toEqual([])
    for (const depth of [65, 3100, 20000]) {
      const path = await writeNested(depth)
      const r = await resolveAll("a.ts", locations)
      expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
      expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
    }
  })

  test.skipIf(!existsSync("/proc/self/pagemap"))(
    "大きさを0と報告する巨大なファイルへのリンクは、上限までしか読まずに読み飛ばす",
    async () => {
      const path = join(root, ".claude/cogni-code.json")
      await symlink("/proc/self/pagemap", path)
      const before = process.memoryUsage().rss
      const r = await resolveAll("a.ts", locations)
      expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024)
      expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
    }
  )

  test("読み飛ばしの理由に、ファイルの中身を含めない", async () => {
    const path = join(root, ".claude/cogni-code.json")
    await write(path, "SECRET-TOKEN-0123456789 not json")
    const r = await resolveAll("a.ts", locations)
    expect(r.unreadableConfigs[0].reason).not.toContain("SECRET")
  })

  test("形の違う要素を大量に並べた設定は、例外にならずに読み飛ばす", async () => {
    const path = join(root, ".claude/cogni-code.json")
    await write(
      path,
      `{"lspServers":{"a":{"command":"ok","extensionToLanguage":{".ts":"x"},"args":[${"0,".repeat(150000)}0]}}}`
    )
    const r = await resolveAll("a.ts", locations)
    expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
    expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
    expect(r.unreadableConfigs[0].reason.length).toBeLessThan(2000)
  })

  test("読み飛ばしの理由に、ファイルのキー名を含めず、長さを抑える", async () => {
    const path = join(root, ".claude/cogni-code.json")
    const servers: Record<string, unknown> = {}
    for (let i = 0; i < 5000; i++) servers[`SECRET_NAME_${i}`] = 0
    servers.x = {
      command: "x",
      extensionToLanguage: { SECRETKEY: "a" },
      env: { SECRET_ENV: 1 }
    }
    await write(path, { lspServers: servers })
    const { reason } = (await resolveAll("a.ts", locations))
      .unreadableConfigs[0]
    expect(reason).not.toContain("SECRET")
    expect(reason).toContain("lspServers")
    expect(reason.length).toBeLessThan(2000)
  })

  test("入れ子が深すぎる理由に、サーバー名を含めない", async () => {
    const path = join(root, ".claude/cogni-code.json")
    const nested = `${"[".repeat(100)}${"]".repeat(100)}`
    await write(
      path,
      `{"lspServers":{"SECRET_SERVER":{"command":"x","extensionToLanguage":{".ts":"t"},"settings":${nested}}}}`
    )
    const { reason } = (await resolveAll("a.ts", locations))
      .unreadableConfigs[0]
    expect(reason).not.toContain("SECRET")
  })

  test("ちょうど 1MiB の設定は読み、1バイト超えると読み飛ばす", async () => {
    const path = join(root, ".claude/cogni-code.json")
    const body = (pad: number) =>
      `{"lspServers":{"x":{"command":"x","extensionToLanguage":{".ts":"t"}}}}${" ".repeat(pad)}`
    const base = body(0).length
    await write(path, body(1024 * 1024 - base))
    expect((await resolveAll("a.ts", locations)).candidates[0].name).toBe("x")
    await write(path, body(1024 * 1024 - base + 1))
    expect(
      (await resolveAll("a.ts", locations)).unreadableConfigs.map((u) => u.path)
    ).toEqual([path])
  })

  test("ディレクトリとデバイスへのリンクの設定は、通常のファイルでないとして読み飛ばす", async () => {
    const path = join(root, ".claude/cogni-code.json")
    // Windows には、/dev のデバイスが無い。ディレクトリへのリンクだけを確かめる
    const targets =
      process.platform === "win32" ? [tmp] : [tmp, "/dev/zero", "/dev/null"]
    for (const target of targets) {
      await rm(path, { force: true })
      await symlink(target, path)
      const r = await resolveAll("a.ts", locations)
      expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
      expect(r.unreadableConfigs.map((u) => u.path)).toEqual([path])
    }
  })

  test(".claude が通常のファイルなら、設定が無いものとして扱う", async () => {
    await rm(join(root, ".claude"), { recursive: true })
    await write(join(root, ".claude"), "x")
    const r = await resolveAll("a.ts", locations)
    expect(names(r.candidates)).toEqual(["tsc", "typescript", "vtsls"])
    expect(r.unreadableConfigs).toEqual([])
  })

  test("対応する拡張子の一覧は、ふつうの形でない拡張子を JSON の形にする", async () => {
    await write(join(userDir, "cogni-code.json"), {
      lspServers: {
        x: { command: "x", extensionToLanguage: { ".q\n- 偽の行": "q" } }
      }
    })
    const err = await resolveAll("a.zzz", locations).catch((e) => e)
    expect(err).toBeInstanceOf(UnsupportedExtensionError)
    expect(err.message.split("\n")).toHaveLength(1)
    expect(err.message).toContain(" .ts ")
  })

  test("unreadableNote は、パスと理由を JSON の形で1行にする", () => {
    const note = unreadableNote([
      { path: "/a\n/b.json", reason: "x\n- 偽の行" }
    ])
    expect(note.split("\n")).toHaveLength(1)
  })

  test("読み飛ばした設定が無ければ、unreadableConfigs は空", async () => {
    const r = await resolveAll("a.ts", locations)
    expect(r.unreadableConfigs).toEqual([])
  })
})

describe("設定ファイルの検証", () => {
  const bad = async (body: unknown) => {
    const file = join(userDir, "cogni-code.json")
    await write(file, body)
    const err = await resolveCandidates("a.ts", locations).catch((e) => e)
    expect(err).toBeInstanceOf(ConfigError)
    expect(err.path).toBe(file)
    expect(err.message).toContain(file)
    await rm(file)
  }

  test("読めない JSON は ConfigError で、path がそのファイルを指す", async () => {
    await bad("{ not json")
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

describe("canonicalDefinition と needsApproval", () => {
  const base: ServerDefinition = {
    name: "x",
    command: "x",
    args: ["--a", "--b"],
    extensionToLanguage: { ".ts": "typescript", ".js": "javascript" },
    env: { A: "1" },
    initializationOptions: { k: 1 },
    settings: { outer: { inner: "v" } },
    startupTimeout: 5000,
    source: "project",
    sourcePath: "/repo/.claude/cogni-code.json"
  }

  test("canonicalDefinition は、キーの順と空白に左右されない", () => {
    const reordered: ServerDefinition = {
      sourcePath: base.sourcePath,
      source: "project",
      startupTimeout: 5000,
      settings: { outer: { inner: "v" } },
      initializationOptions: { k: 1 },
      env: { A: "1" },
      extensionToLanguage: { ".js": "javascript", ".ts": "typescript" },
      args: ["--a", "--b"],
      command: "x",
      name: "x"
    }
    expect(canonicalDefinition(reordered)).toBe(canonicalDefinition(base))
    expect(canonicalDefinition(base)).not.toMatch(/\s/)
    expect(JSON.parse(canonicalDefinition(base)).name).toBe("x")
  })

  test("canonicalDefinition は、どの値の変更でも変わる", () => {
    const variants: ServerDefinition[] = [
      { ...base, name: "y" },
      { ...base, command: "y" },
      { ...base, args: ["--b", "--a"] },
      { ...base, env: { A: "2" } },
      { ...base, settings: { outer: { inner: "w" } } },
      { ...base, initializationOptions: { k: 2 } },
      { ...base, extensionToLanguage: { ".ts": "typescript" } },
      { ...base, startupTimeout: 5001 }
    ]
    const all = new Set([base, ...variants].map((d) => canonicalDefinition(d)))
    expect(all.size).toBe(variants.length + 1)
  })

  test("canonicalDefinition は、整数に見えるキーも文字コードの順に並べる", () => {
    const c = canonicalDefinition({ ...base, settings: { "9": 2, "10": 1 } })
    expect(c).toContain('"settings":{"10":1,"9":2}')
  })

  test("canonicalDefinition は、source と sourcePath を含まない", () => {
    expect(
      canonicalDefinition({ ...base, source: "user", sourcePath: "/other" })
    ).toBe(canonicalDefinition(base))
    expect(canonicalDefinition(base)).not.toContain("sourcePath")
  })

  test("needsApproval は projectLocal と project だけ true", () => {
    const of = (source: ServerDefinition["source"]) =>
      needsApproval({ ...base, source })
    expect(of("projectLocal")).toBe(true)
    expect(of("project")).toBe(true)
    expect(of("user")).toBe(false)
    expect(of("builtin")).toBe(false)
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
