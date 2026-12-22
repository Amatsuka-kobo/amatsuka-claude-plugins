import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { definition, environment, place } from "../hooks/__test__/helpers/hook"
import { runTs } from "../testing/run-ts"

const SCRIPT = fileURLToPath(new URL("../pick-delegate.ts", import.meta.url))
let project: string

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "better-agentics-"))
})

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true })
})

function run(input: string, env: NodeJS.ProcessEnv = {}): unknown {
  const output = runTs(SCRIPT, ["--dir", project], {
    input,
    env: environment(env),
    encoding: "utf8"
  })
  expect(output.trimEnd().split("\n")).toHaveLength(1)
  return JSON.parse(output)
}

describe("pick-delegate", () => {
  it("stdin の JSON を読み、--dir の定義から委譲先を返す", () => {
    place(project, "lead", definition("lead", "escalation"))
    expect(
      run(JSON.stringify({ reason: "stuck", task: { summary: "x" } }))
    ).toEqual({
      ok: true,
      reason: "stuck",
      agents: [{ role: "escalation", mode: "custom", agentType: "lead" }]
    })
  })

  it("--input のファイルから JSON を読む", () => {
    place(project, "lead", definition("lead", "escalation"))
    const file = path.join(project, "input.json")
    fs.writeFileSync(
      file,
      JSON.stringify({ reason: "stuck", task: { summary: "x" } })
    )
    const output = runTs(SCRIPT, ["--dir", project, "--input", file], {
      input: "",
      env: environment({}),
      encoding: "utf8"
    })
    expect(JSON.parse(output)).toMatchObject({
      ok: true,
      agents: [{ agentType: "lead" }]
    })
  })

  it("--input のファイルが無ければ ok: false を返す", () => {
    const output = runTs(
      SCRIPT,
      ["--dir", project, "--input", path.join(project, "none.json")],
      { input: "", env: environment({}), encoding: "utf8" }
    )
    expect(JSON.parse(output)).toMatchObject({
      ok: false,
      error: "invalid-input"
    })
  })

  it("--input に値が無ければ invalid-input を返す", () => {
    const output = runTs(SCRIPT, ["--dir", project, "--input"], {
      input: "",
      env: environment({}),
      encoding: "utf8"
    })
    expect(JSON.parse(output)).toEqual({
      ok: false,
      error: "invalid-input",
      message: "--input: is required"
    })
  })

  it("CLAUDE_PROJECT_DIR を --dir より優先する", () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "better-agentics-"))
    try {
      place(other, "other-lead", definition("other-lead", "escalation"))
      place(project, "lead", definition("lead", "escalation"))
      expect(
        run(JSON.stringify({ reason: "stuck", task: { summary: "x" } }), {
          CLAUDE_PROJECT_DIR: other
        })
      ).toMatchObject({ agents: [{ agentType: "other-lead" }] })
    } finally {
      fs.rmSync(other, { recursive: true, force: true })
    }
  })

  it("定義が無ければ Standard Agent モードで、同梱の前置きを付けて返す", () => {
    const output = run(
      JSON.stringify({ reason: "stuck", task: { summary: "x" }, lang: "ja" })
    ) as { agents: { preamble: string }[] }
    expect(output).toMatchObject({
      ok: true,
      agents: [
        {
          role: "escalation",
          mode: "standard",
          agentType: "general-purpose",
          model: "fable",
          effort: "high"
        }
      ]
    })
    expect(output.agents[0]?.preamble).toContain("役割 ID: escalation")
    expect(output.agents[0]?.preamble).toContain("# サブエージェントの規律")
  })

  it("consult は advisor を同梱の前置き付きで返す", () => {
    const output = run(
      JSON.stringify({ reason: "consult", task: { summary: "x" }, lang: "ja" })
    ) as { agents: { preamble: string }[] }
    expect(output).toMatchObject({
      ok: true,
      reason: "consult",
      agents: [{ role: "advisor", model: "fable", effort: "high" }]
    })
    expect(output.agents[0]?.preamble).toContain("役割 ID: advisor")
  })

  it("壊れた設定ファイルなら invalid-config を返す", () => {
    fs.mkdirSync(path.join(project, ".claude", "better-agentics"), {
      recursive: true
    })
    fs.writeFileSync(
      path.join(project, ".claude", "better-agentics", "config.json"),
      "{"
    )
    expect(
      run(JSON.stringify({ reason: "stuck", task: { summary: "x" } }))
    ).toMatchObject({ ok: false, error: "invalid-config" })
  })

  it("CLAUDE_CODE_FORK_SUBAGENT=0 なら文脈の要る作業は self になる", () => {
    expect(
      run(
        JSON.stringify({
          reason: "split",
          parentModel: "sonnet",
          tasks: [{ id: "a", summary: "x", needsContext: true }]
        }),
        { CLAUDE_CODE_FORK_SUBAGENT: "0" }
      )
    ).toEqual({
      ok: true,
      reason: "split",
      assignments: [{ id: "a", mode: "self" }]
    })
  })

  it("不正な JSON でも終了コード 0 で invalid-input を返す", () => {
    expect(run("{")).toMatchObject({ ok: false, error: "invalid-input" })
  })

  it("キーが空白だけなら Jev を呼ばずに候補を options で返す", () => {
    place(project, "a", definition("a", "code-review"))
    place(project, "b", definition("b", "design-review"))
    expect(
      run(
        JSON.stringify({
          reason: "review",
          task: { summary: "x", artifacts: [] }
        }),
        { TYPESAFE_API_KEY: "   " }
      )
    ).toMatchObject({
      ok: true,
      reason: "review",
      options: expect.arrayContaining([
        { role: "code-review", criteria: expect.any(String) }
      ])
    })
  })
})
