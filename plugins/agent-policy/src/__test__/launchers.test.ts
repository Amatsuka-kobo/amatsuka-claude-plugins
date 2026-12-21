// 全プラグインのランチャー(bin/<plugin>-run と bin/<plugin>-run.ps1)と、hooks.json の1行を確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の1〜3を参照。
// 他のプラグインのファイルはファイルとして読むだけで、import はしない。

import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { hookCommand, parseHookCommand } from "./helpers/hook-command.js"

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)
const pluginsDir = path.dirname(pluginRoot)
const reference = path.join(pluginRoot, "bin", "agent-policy-run")

/** bin/<plugin>-run を持つプラグイン。まだ移していないプラグインは対象にしない */
const migrated = fs
  .readdirSync(pluginsDir)
  .filter((name) =>
    fs.existsSync(path.join(pluginsDir, name, "bin", `${name}-run`))
  )
  .sort()

const hookFiles = (name: string): string[] =>
  ["hooks.json", "grok-hooks.json"]
    .map((f) => path.join(pluginsDir, name, "hooks", f))
    .filter((f) => fs.existsSync(f))

type Hook = { type: string; command?: string; onFailure?: string }
type Group = { hooks: Hook[] }

function commandHooks(file: string): { event: string; hook: Hook }[] {
  const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
    hooks: Record<string, Group[]>
  }
  return Object.entries(json.hooks).flatMap(([event, groups]) =>
    groups.flatMap((g) =>
      g.hooks
        .filter((h) => h.type === "command")
        .map((hook) => ({ event, hook }))
    )
  )
}

/** 実際に起動でき、終了コード0を返すかで、その実行ファイルが使えるかを決める(壊れたシムを除く) */
function hasCommand(name: string): boolean {
  const probe: Record<string, string[]> = {
    sh: ["-c", "exit 0"],
    pwsh: ["-NoProfile", "-Command", "exit 0"],
    powershell: ["-NoProfile", "-Command", "exit 0"]
  }
  const r = spawnSync(name, probe[name] ?? ["--version"], { stdio: "ignore" })
  return r.error === undefined && r.status === 0
}

describe("ランチャーのファイル", () => {
  test("agent-policy が移行済みの対象に入っている", () => {
    expect(migrated).toContain("agent-policy")
  })

  test.each(
    migrated
  )("%s: sh と PowerShell のランチャーが基準と同じ中身である", (name) => {
    const bin = path.join(pluginsDir, name, "bin")
    expect(fs.readFileSync(path.join(bin, `${name}-run`))).toEqual(
      fs.readFileSync(reference)
    )
    expect(fs.readFileSync(path.join(bin, `${name}-run.ps1`))).toEqual(
      fs.readFileSync(`${reference}.ps1`)
    )
  })

  test.each(
    migrated
  )("%s: ランチャーは CR を含まず、.ps1 は ASCII だけで書く", (name) => {
    const bin = path.join(pluginsDir, name, "bin")
    const sh = fs.readFileSync(path.join(bin, `${name}-run`), "utf8")
    const ps1 = fs.readFileSync(path.join(bin, `${name}-run.ps1`), "utf8")
    expect(sh.includes("\r")).toBe(false)
    expect(ps1.includes("\r")).toBe(false)
    expect(Buffer.from(ps1).every((b) => b < 0x80)).toBe(true)
  })

  test.skipIf(process.platform === "win32").each(migrated)(
    "%s: sh のランチャーに実行ビットが付いている",
    (name) => {
      const mode = fs.statSync(
        path.join(pluginsDir, name, "bin", `${name}-run`)
      ).mode
      expect(mode & 0o111).not.toBe(0)
    }
  )
})

/** bin/<plugin>-mcp を持つプラグイン(MCP サーバーを持つプラグイン) */
const mcpPlugins = fs
  .readdirSync(pluginsDir)
  .filter((name) =>
    fs.existsSync(path.join(pluginsDir, name, "bin", `${name}-mcp`))
  )
  .sort()

describe("MCP サーバーのランチャーのファイル", () => {
  test.each(
    mcpPlugins
  )("%s: sh のランチャーは全プラグインで同じ中身で、CR を含まず、Windows 用の .exe を並べる", (name) => {
    const bin = path.join(pluginsDir, name, "bin")
    const first = path.join(
      pluginsDir,
      mcpPlugins[0],
      "bin",
      `${mcpPlugins[0]}-mcp`
    )
    const sh = fs.readFileSync(path.join(bin, `${name}-mcp`))
    expect(sh).toEqual(fs.readFileSync(first))
    expect(sh.includes(0x0d)).toBe(false)
    expect(fs.existsSync(path.join(bin, `${name}-mcp.exe`))).toBe(true)
  })

  test.skipIf(process.platform === "win32").each(mcpPlugins)(
    "%s: sh のランチャーに実行ビットが付いている",
    (name) => {
      const mode = fs.statSync(
        path.join(pluginsDir, name, "bin", `${name}-mcp`)
      ).mode
      expect(mode & 0o111).not.toBe(0)
    }
  )
})

describe("hooks.json の1行", () => {
  const cases = migrated.flatMap((name) =>
    hookFiles(name).flatMap((file) =>
      commandHooks(file).map(({ event, hook }) => ({ name, file, event, hook }))
    )
  )

  test.each(cases)("$name $event: 1行が関数の出力と一致する", ({
    name,
    hook
  }) => {
    const parsed = parseHookCommand(hook.command ?? "")
    expect(parsed, `テンプレートの形でない: ${hook.command}`).not.toBeNull()
    if (parsed === null) return
    expect(parsed.plugin).toBe(name)
    expect(hook.command).toBe(hookCommand(name, parsed.script, parsed.args))
    expect(
      fs.existsSync(path.join(pluginsDir, name, "scripts", parsed.script)),
      `${parsed.script} が scripts/ に無い`
    ).toBe(true)
  })

  test.each(
    cases.filter(
      (c) => c.event === "PreToolUse" || c.event === "PermissionRequest"
    )
  )("$name $event: onFailure を明示している", ({ hook }) => {
    expect(["block", "continue"]).toContain<unknown>(hook.onFailure)
  })
})

describe("ランチャーの動き", () => {
  // 空白と日本語を含むプラグインのルートに、ランチャーと検査用のスクリプトを置く
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "launchers-"))
  const root = path.join(tmp, "plug 日本")
  fs.mkdirSync(path.join(root, "bin"), { recursive: true })
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true })
  fs.copyFileSync(reference, path.join(root, "bin", "probe-run"))
  fs.copyFileSync(`${reference}.ps1`, path.join(root, "bin", "probe-run.ps1"))
  fs.chmodSync(path.join(root, "bin", "probe-run"), 0o755)
  fs.writeFileSync(
    path.join(root, "scripts", "probe.mjs"),
    [
      'let input = ""',
      'process.stdin.setEncoding("utf8")',
      'process.stdin.on("data", (c) => { input += c })',
      'process.stdin.on("end", () => {',
      '  const rt = typeof Bun !== "undefined" ? "bun" : typeof Deno !== "undefined" ? "deno" : "node"',
      "  process.stdout.write(JSON.stringify({ rt, args: process.argv.slice(2), input }))",
      "  process.exit(Number(process.env.PROBE_EXIT ?? 0))",
      "})"
    ].join("\n")
  )
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

  const line = hookCommand("probe", "probe.mjs", ["SessionStart"])
  const runtimes = ["node", "bun", "deno"].filter(hasCommand)

  // bun test に test.runIf は無いので skipIf で書く
  test.skipIf(process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES !== "1")(
    "CI では node・bun・deno と、OS のシェルが揃っている",
    () => {
      expect(runtimes).toEqual(["node", "bun", "deno"])
      const required =
        process.platform === "win32"
          ? ["sh", "pwsh", "powershell"]
          : ["sh", "pwsh"]
      expect(required.filter(hasCommand)).toEqual(required)
    }
  )
  const shells: {
    name: string
    run: (env: NodeJS.ProcessEnv, input: string) => ReturnType<typeof spawnSync>
  }[] = []
  // Windows でも Git Bash の sh があれば流す。Git Bash のある Windows の hook は sh で動く
  if (hasCommand("sh")) {
    shells.push({
      name: "sh",
      run: (env, input) =>
        spawnSync("sh", ["-c", line], { env, input, encoding: "utf8" })
    })
  }
  for (const ps of ["pwsh", "powershell"].filter(hasCommand)) {
    // Claude Code は PowerShell の1行の ${CLAUDE_PLUGIN_ROOT} を ${env:CLAUDE_PLUGIN_ROOT} に書き換え、末尾に判定を付けて起動する
    const psLine = `${line.replaceAll("$" + "{CLAUDE_PLUGIN_ROOT}", "$" + "{env:CLAUDE_PLUGIN_ROOT}")}\n; if (-not $?) { if ($LASTEXITCODE -eq 2) { exit 2 } }`
    shells.push({
      name: ps,
      run: (env, input) =>
        spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", psLine], {
          env,
          input,
          encoding: "utf8"
        })
    })
  }

  const baseEnv = (extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CLAUDE_PLUGIN_ROOT: root,
      ...extra
    }
    for (const [k, v] of Object.entries(extra))
      if (v === undefined) delete env[k]
    return env
  }

  const matrix = shells.flatMap((s) =>
    runtimes.map((rt) => ({ shell: s.name, rt, s }))
  )

  test.each(
    matrix
  )("$shell: $rt で起動し、標準入力と引数と終了コード2が通る", ({ rt, s }) => {
    const r = s.run(
      baseEnv({ AMATSUKA_JS_RUNTIME: rt, PROBE_EXIT: "2" }),
      '{"k":"日本語"}'
    )
    expect(r.status, String(r.stderr)).toBe(2)
    expect(JSON.parse(String(r.stdout))).toEqual({
      rt,
      args: ["SessionStart"],
      input: '{"k":"日本語"}'
    })
  })

  test.each(shells)("$name: 未設定と空文字列は node で起動する", (s) => {
    for (const value of [undefined, ""]) {
      const r = s.run(baseEnv({ AMATSUKA_JS_RUNTIME: value }), "{}")
      expect(r.status, String(r.stderr)).toBe(0)
      expect(JSON.parse(String(r.stdout)).rt).toBe("node")
    }
  })

  test.each(shells)("$name: 不正な値は理由を出して終了コード1になる", (s) => {
    for (const value of [
      "python",
      "Node",
      "deno ",
      "/usr/bin/node",
      "de\u00adno",
      "deno\u200b",
      "node\n"
    ]) {
      const r = s.run(baseEnv({ AMATSUKA_JS_RUNTIME: value }), "{}")
      expect(r.status).toBe(1)
      expect(String(r.stderr)).toContain(
        "AMATSUKA_JS_RUNTIME must be node, bun or deno"
      )
    }
  })

  // 実行環境の名前に当たらない値(空のディレクトリだけの PATH)で、シェル自身は絶対パスで起動する。
  // シェルと同じ場所に deno がある環境では確かめられないので、そのシェルは飛ばしてレポートに残す
  for (const s of shells) {
    const empty = fs.mkdtempSync(path.join(tmp, "empty-"))
    const searchPath = [
      empty,
      path.dirname(whichSync(s.name)),
      ...(process.platform === "win32" ? [] : ["/usr/bin", "/bin"])
    ].join(path.delimiter)
    const run = whichSync("deno", searchPath) === "" ? test : test.skip
    run(
      `${s.name}: 実行環境が PATH に無いときは理由を出して終了コード1になる`,
      () => {
        const env = baseEnv({ AMATSUKA_JS_RUNTIME: "deno" })
        env.PATH = searchPath
        const r = s.run(env, "{}")
        expect(r.status).toBe(1)
        expect(String(r.stderr)).toContain("not found in PATH")
      }
    )
  }

  // スキル本文は PowerShell ツールから bin/<plugin>-run.ps1 を名前で呼ぶ。ここではパスで直接呼んで中身を確かめる
  const ps1 = path.join(root, "bin", "probe-run.ps1")
  const launchers: {
    name: string
    run: (
      env: NodeJS.ProcessEnv,
      input: string,
      args: string
    ) => ReturnType<typeof spawnSync>
  }[] = []
  if (hasCommand("sh")) {
    launchers.push({
      name: "sh",
      run: (env, input, args) =>
        spawnSync(
          "sh",
          ["-c", `"$0" probe.mjs ${args}`, path.join(root, "bin", "probe-run")],
          {
            env,
            input,
            encoding: "utf8"
          }
        )
    })
  }
  for (const ps of ["pwsh", "powershell"].filter(hasCommand)) {
    launchers.push({
      name: `${ps} .ps1`,
      run: (env, input, args) =>
        spawnSync(
          ps,
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            `& '${ps1}' probe.mjs ${args}; exit $LASTEXITCODE`
          ],
          { env, input, encoding: "utf8" }
        )
    })
  }

  const launcherMatrix = launchers.flatMap((l) =>
    runtimes.map((rt) => ({ launcher: l.name, rt, l }))
  )

  test.each(
    launcherMatrix
  )("$launcher: $rt で起動し、引数と標準入力と終了コード2が通る", ({
    rt,
    l
  }) => {
    const r = l.run(
      baseEnv({ AMATSUKA_JS_RUNTIME: rt, PROBE_EXIT: "2" }),
      '{"k":"日本語"}',
      "--tools a,b 'c d' 日本"
    )
    expect(r.status, String(r.stderr)).toBe(2)
    expect(JSON.parse(String(r.stdout))).toEqual({
      rt,
      args: ["--tools", "a,b", "c d", "日本"],
      input: '{"k":"日本語"}'
    })
  })

  test.each(
    launchers.filter((l) => l.name !== "sh")
  )("$name: パイプで渡した入力を子の標準入力に渡す", (l) => {
    const ps = l.name.split(" ")[0]
    const r = spawnSync(
      ps,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `'{"k":"日本語"}' | & '${ps1}' probe.mjs a,b; exit $LASTEXITCODE`
      ],
      {
        env: baseEnv({ AMATSUKA_JS_RUNTIME: undefined, PROBE_EXIT: "2" }),
        encoding: "utf8"
      }
    )
    expect(r.status, String(r.stderr)).toBe(2)
    const out = JSON.parse(String(r.stdout))
    expect(out.args).toEqual(["a,b"])
    // PowerShell はパイプの末尾に改行を足し、Windows PowerShell 5.1 は先頭に BOM を付けることがある
    expect(out.input.replace(/^\ufeff/, "").trimEnd()).toBe('{"k":"日本語"}')
  })

  test.each(
    launchers
  )("$name: カンマ区切りの引数が1つだけでも割らない", (l) => {
    const r = l.run(baseEnv({ AMATSUKA_JS_RUNTIME: undefined }), "{}", "x,y")
    expect(r.status, String(r.stderr)).toBe(0)
    expect(JSON.parse(String(r.stdout)).args).toEqual(["x,y"])
  })

  test.each(
    launchers
  )("$name: 不正な値は理由を出して終了コード1になる", (l) => {
    for (const value of ["python", "de\u00adno", "node\n"]) {
      const r = l.run(baseEnv({ AMATSUKA_JS_RUNTIME: value }), "{}", "")
      expect(r.status).toBe(1)
      expect(String(r.stderr)).toContain(
        "AMATSUKA_JS_RUNTIME must be node, bun or deno"
      )
    }
  })

  test.each(
    launchers
  )("$name: スクリプト名が無いときは使い方を出して終了コード1になる", (l) => {
    const r =
      l.name === "sh"
        ? spawnSync("sh", [path.join(root, "bin", "probe-run")], {
            encoding: "utf8"
          })
        : spawnSync(
            l.name.split(" ")[0],
            [
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-Command",
              `& '${ps1}'; exit $LASTEXITCODE`
            ],
            { encoding: "utf8" }
          )
    expect(r.status).toBe(1)
    expect(String(r.stderr)).toContain("usage:")
  })
})

/** PATH から実行ファイルを探す。見つからなければ空文字列 */
function whichSync(name: string, searchPath = process.env.PATH ?? ""): string {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""]
  for (const dir of searchPath.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext)
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
    }
  }
  return ""
}
