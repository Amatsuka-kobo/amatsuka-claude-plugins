import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { bundledScript, runTs } from "../../testing/run-ts.js"

const HOOK = fileURLToPath(new URL("../delegation-gate.ts", import.meta.url))

interface Invocation {
  stdout: string
  stderr: string
}

let sandbox: string
let project: string
let captureIndex: number

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "agent-policy-gate-"))
  project = path.join(sandbox, "project")
  fs.mkdirSync(project)
  captureIndex = 0
})

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true })
})

function environment(
  gateValue: string | undefined,
  overrides: NodeJS.ProcessEnv = {}
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.AMATSUKA_AGENT_DELEGATION_GATE
  delete env.AMATSUKA_AGENT_AUTO_INJECTION
  delete env.CLAUDE_PROJECT_DIR
  if (gateValue !== undefined) env.AMATSUKA_AGENT_DELEGATION_GATE = gateValue
  return {
    ...env,
    CLAUDE_PROJECT_DIR: project,
    ...overrides
  }
}

function invokeRaw(
  input: string | undefined,
  options: {
    gateValue?: string | undefined
    env?: NodeJS.ProcessEnv
    cwd?: string
  } = {}
): Invocation {
  const gateValue = Object.hasOwn(options, "gateValue")
    ? options.gateValue
    : "on"
  const stderrPath = path.join(sandbox, `stderr-${captureIndex}.txt`)
  captureIndex += 1
  const stderrFd = fs.openSync(stderrPath, "w+")
  let stdout: string
  try {
    stdout = runTs(HOOK, [], {
      cwd: options.cwd,
      env: environment(gateValue, options.env),
      input,
      stdio: ["pipe", "pipe", stderrFd]
    })
  } finally {
    fs.closeSync(stderrFd)
  }
  return { stdout, stderr: fs.readFileSync(stderrPath, "utf8") }
}

function invoke(
  input: Record<string, unknown>,
  options: Parameters<typeof invokeRaw>[1] = {}
): Invocation {
  return invokeRaw(JSON.stringify(input), options)
}

function hookInput(
  toolName = "Write",
  toolInput: Record<string, unknown> = {
    file_path: path.join(project, "plugins", "demo", "src", "target.ts")
  }
): Record<string, unknown> {
  return {
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: toolInput,
    cwd: project
  }
}

function writeConfig(
  value:
    | string
    | {
        denyGlobs: string[]
        mcpTools?: Record<string, { pathParam: string; absolute: boolean }>
      }
): string {
  const dir = path.join(project, ".claude", "agent-policy")
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, "delegation-gate.json")
  fs.writeFileSync(
    file,
    typeof value === "string" ? value : JSON.stringify(value)
  )
  return file
}

function denialReason(stdout: string): string {
  const parsed = JSON.parse(stdout) as {
    hookSpecificOutput: { permissionDecisionReason: string }
  }
  return parsed.hookSpecificOutput.permissionDecisionReason
}

function projectEntries(): string[] {
  const entries: string[] = []
  const visit = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name)
      entries.push(path.relative(project, absolute))
      if (entry.isDirectory()) visit(absolute)
    }
  }
  visit(project)
  return entries.sort()
}

describe("opt-in と fail-open", () => {
  it.each([
    "1",
    "true",
    "on",
    "ON",
    " on "
  ])("opt-in 値 %j で gate を有効にする", (gateValue) => {
    writeConfig({ denyGlobs: ["plugins/*/src/**"] })

    const result = invoke(hookInput(), { gateValue })

    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
    expect(result.stderr).toBe("")
  })

  it.each([
    undefined,
    "",
    "yes",
    "2",
    "enabled",
    "false",
    "off"
  ])("opt-in 値 %j では無効のままにする", (gateValue) => {
    const result = invoke(hookInput(), { gateValue })

    expect(result).toEqual({ stdout: "", stderr: "" })
  })

  it("agent_id があれば保護パスでも通過させる", () => {
    writeConfig({ denyGlobs: ["plugins/*/src/**"] })

    const result = invoke({ ...hookInput(), agent_id: "subagent-1" })

    expect(result).toEqual({ stdout: "", stderr: "" })
  })

  it.each(["{broken", ""])("壊れた入力 %j を fail-open する", (input) => {
    writeConfig({ denyGlobs: ["plugins/*/src/**"] })

    const result = invokeRaw(input)

    expect(result.stdout).toBe("")
    expect(result.stderr).toContain("stdin")
  })
})

describe("設定", () => {
  it("設定ファイルが無いとき stderr へ 1 行だけ通知する", () => {
    const configPath = path.join(
      project,
      ".claude",
      "agent-policy",
      "delegation-gate.json"
    )

    const result = invoke(hookInput())

    expect(result.stdout).toBe("")
    expect(result.stderr.trim().split("\n")).toHaveLength(1)
    expect(result.stderr).toContain(
      `delegation-gate: 有効化されているが設定ファイルが無い(${configPath})`
    )
  })

  it("設定ファイルが壊れた JSON のとき stderr へ 1 行だけ通知する", () => {
    const configPath = writeConfig("{broken")

    const result = invoke(hookInput())

    expect(result.stdout).toBe("")
    expect(result.stderr.trim().split("\n")).toHaveLength(1)
    expect(result.stderr).toContain("設定ファイルが壊れている")
    expect(result.stderr).toContain(configPath)
  })

  it("設定ファイルが存在するが読めないとき stderr へ 1 行だけ通知する", () => {
    const configPath = writeConfig({ denyGlobs: ["plugins/*/src/**"] })
    fs.chmodSync(configPath, 0o000)

    try {
      const result = invoke(hookInput())

      expect(result.stdout).toBe("")
      expect(result.stderr.trim().split("\n")).toHaveLength(1)
      expect(result.stderr).toContain(
        `delegation-gate: 有効化されているが設定ファイルを読めない(${configPath})`
      )
    } finally {
      fs.chmodSync(configPath, 0o644)
    }
  })

  it("denyGlobs が空配列のとき stderr へ 1 行だけ通知する", () => {
    const configPath = writeConfig({ denyGlobs: [] })

    const result = invoke(hookInput())

    expect(result.stdout).toBe("")
    expect(result.stderr.trim().split("\n")).toHaveLength(1)
    expect(result.stderr).toContain("denyGlobs が空である")
    expect(result.stderr).toContain(configPath)
  })

  it("設定に残った ttlSeconds は値が不正でも無視して deny する", () => {
    writeConfig('{"denyGlobs":["plugins/*/src/**"],"ttlSeconds":"broken"}')

    const result = invoke(hookInput())

    expect(result.stderr).toBe("")
    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
  })
})

describe("ツールとパスの判定", () => {
  beforeEach(() => {
    writeConfig({
      denyGlobs: ["plugins/*/src/**", "notebooks/**"],
      mcpTools: {
        mcp__example__absolute_edit: {
          pathParam: "target",
          absolute: true
        },
        mcp__example__relative_edit: {
          pathParam: "relative_path",
          absolute: false
        }
      }
    })
  })

  it("対象外のツール名は通過させる", () => {
    const result = invoke(hookInput("Read", { file_path: "ignored" }))

    expect(result).toEqual({ stdout: "", stderr: "" })
  })

  it.each([
    ["Edit", "file_path", "plugins/demo/src/edit.ts"],
    ["Write", "file_path", "plugins/demo/src/write.ts"],
    ["NotebookEdit", "notebook_path", "notebooks/demo.ipynb"]
  ])("%s の %s から絶対パスを取り出す", (toolName, pathParam, target) => {
    const result = invoke(
      hookInput(toolName, { [pathParam]: path.join(project, target) })
    )

    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
  })

  it("プロジェクトルート外の絶対パスは通過させる", () => {
    const result = invoke(
      hookInput("Write", {
        file_path: path.join(
          sandbox,
          "outside",
          "plugins",
          "demo",
          "src",
          "x.ts"
        )
      })
    )

    expect(result).toEqual({ stdout: "", stderr: "" })
  })

  it("glob に一致したとき deny JSON を返す", () => {
    const result = invoke(hookInput())
    const output = JSON.parse(result.stdout) as {
      hookSpecificOutput: Record<string, unknown>
    }

    expect(output.hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "deny"
    })
    expect(result.stdout.endsWith("\n")).toBe(true)
  })

  it("glob に一致しないパスは通過させる", () => {
    const result = invoke(
      hookInput("Write", { file_path: path.join(project, "README.md") })
    )

    expect(result).toEqual({ stdout: "", stderr: "" })
  })

  it("mcpTools の absolute: true で絶対パスを取り出す", () => {
    const result = invoke(
      hookInput("mcp__example__absolute_edit", {
        target: path.join(project, "plugins", "demo", "src", "mcp.ts")
      })
    )

    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
  })

  it("mcpTools の absolute: false で相対パスを取り出す", () => {
    const result = invoke(
      hookInput("mcp__example__relative_edit", {
        relative_path: "plugins/demo/src/mcp.ts"
      })
    )

    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
  })
})

describe("deny 理由", () => {
  it("固定文を返し、役割マーカー付き定義があっても対応表を含めない", () => {
    writeConfig({ denyGlobs: ["plugins/*/src/**"] })
    const agentsDir = path.join(project, ".claude", "agents")
    fs.mkdirSync(agentsDir, { recursive: true })
    fs.writeFileSync(
      path.join(agentsDir, "lead.md"),
      [
        "---",
        "name: project-lead",
        "model: opus",
        "tools: Read, Edit",
        "agent-policy-role: complex-impl",
        "---",
        ""
      ].join("\n")
    )

    const result = invoke(hookInput(), {
      env: { AMATSUKA_AGENT_AUTO_INJECTION: "custom" }
    })

    expect(denialReason(result.stdout)).toBe(
      "delegation-gate: このパスはメインセッションでは編集しない運用である。担当表の役割に従い、Agent tool で委譲する。Bash での書き込みや他ツールへの切り替えで回避せず、委譲で進める。"
    )
  })
})

describe("フック経路の不変条件", () => {
  it("フックとして起動された経路ではファイルを作成しない", () => {
    writeConfig({ denyGlobs: ["plugins/*/src/**"] })
    const before = projectEntries()

    const result = invoke(hookInput())

    expect(
      JSON.parse(result.stdout).hookSpecificOutput.permissionDecision
    ).toBe("deny")
    expect(projectEntries()).toEqual(before)
  })
})

describe("標準入力の待ち", () => {
  // Deno は stdin を destroy しても EOF まで終わらないので、打ち切ったときに自分で終える。
  // node と bun は打ち切りが無くても終わるので、Deno で流したときだけ修正を確かめられる
  const deno = spawnSync("deno", ["--version"], { stdio: "ignore" })
  const runtimes: { name: string; command: string; prefix: string[] }[] = [
    { name: "テストの実行環境", command: process.execPath, prefix: [] }
  ]
  if (deno.error === undefined && deno.status === 0) {
    runtimes.push({
      name: "deno",
      command: "deno",
      prefix: ["run", "-A", "--no-config"]
    })
  }

  it.each(
    runtimes
  )("$name: 標準入力が閉じないときは、待ちを打ち切って終了コード0で終わる", async ({
    command,
    prefix
  }) => {
    const child = spawn(command, [...prefix, bundledScript(HOOK)], {
      env: environment("1"),
      stdio: ["pipe", "pipe", "pipe"]
    })
    let stderr = ""
    child.stderr.on("data", (chunk) => {
      stderr += chunk
    })
    const started = performance.now()
    const timer = setTimeout(() => child.kill(), 15_000)
    const code = await new Promise<number | null>((resolve) =>
      child.on("exit", resolve)
    )
    clearTimeout(timer)
    child.stdin.destroy()
    expect(code).toBe(0)
    expect(stderr).toContain("delegation-gate: stdin timeout")
    expect(performance.now() - started).toBeLessThan(10_000)
  }, 20_000)
})
