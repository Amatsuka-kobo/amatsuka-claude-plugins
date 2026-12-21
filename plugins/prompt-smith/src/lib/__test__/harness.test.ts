import { afterEach, expect, test } from "bun:test"
import { buildEvalArgs, describeEnvironment } from "../claude-cli.js"
import { currentHarness, selectHarness } from "../harness.js"

const PREFIX = "zeta-skill-"
const SKILL = "/tmp/w/.agents/skills/zeta-skill-ab12/SKILL.md"

afterEach(() => {
  selectHarness("claude")
})

function verdict(name: string, lines: unknown[]): boolean | null {
  const detector = selectHarness(name).detector(PREFIX)
  for (const line of lines) {
    const result = detector.push(JSON.stringify(line))
    if (result !== null) return result
  }
  return null
}

test("指定が無ければ Claude Code のままで、引数と既定は変わらない", () => {
  const harness = selectHarness(undefined)
  expect(harness.name).toBe("claude")
  expect(harness.command).toBe("claude")
  expect(harness.skillsDir).toEqual([".claude", "skills"])
  expect(harness.defaultModel).toBe("sonnet")
  expect(harness.defaultTimeout).toBe(30)
  expect(harness.evalArgs("q", "opus")).toEqual(buildEvalArgs("q", "opus"))
  expect(describeEnvironment("sonnet", {}).harness).toBeUndefined()
})

test("知らない名前はエラーにする", () => {
  expect(() => selectHarness("cursor")).toThrow("--harness must be one of")
  expect(currentHarness().name).toBe("claude")
})

test("Codex CLI は SKILL.md を読むコマンドを発火とみなす", () => {
  expect(
    verdict("codex", [
      { type: "thread.started" },
      { type: "item.completed", item: { type: "agent_message", text: SKILL } },
      {
        type: "item.started",
        item: {
          type: "command_execution",
          command: `/bin/bash -lc 'cat ${SKILL}'`
        }
      }
    ])
  ).toBe(true)
  // 一覧に名前が出ただけ(出力の中)では発火にしない
  expect(
    verdict("codex", [
      {
        type: "item.completed",
        item: {
          type: "command_execution",
          command: "/bin/bash -lc 'rg --files'",
          aggregated_output: SKILL
        }
      },
      { type: "turn.completed" }
    ])
  ).toBe(false)
  const harness = selectHarness("codex")
  expect(harness.evalArgs("q", undefined)).toEqual([
    "exec",
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    "--skip-git-repo-check",
    "-s",
    "read-only",
    "q"
  ])
  expect(harness.textArgs("p", "m1")).toContain("m1")
  expect(harness.defaultModel).toBeUndefined()
  expect(harness.defaultTimeout).toBe(120)
  expect(describeEnvironment(undefined, {}).harness).toBe("codex")
})

test("Grok Build は read_file の呼び出しを発火とみなす", () => {
  expect(
    verdict("grok", [
      { type: "text", text: "x" },
      {
        type: "tool_call",
        toolName: "read_file",
        rawInput: { target_file: SKILL }
      }
    ])
  ).toBe(true)
  // 名前を検索しただけでは発火にしない
  expect(
    verdict("grok", [
      {
        type: "tool_call",
        toolName: "grep",
        rawInput: { pattern: "zeta-skill-ab12/SKILL.md" }
      },
      { type: "end", stopReason: "end_turn" }
    ])
  ).toBe(false)
})

test("Antigravity は read_file のステップを発火とみなす", () => {
  expect(
    verdict("antigravity", [
      { event: "init" },
      {
        event: "step_update",
        step_update: {
          step_type: "tool",
          tool_name: "read_file",
          tool_info: { name: "read_file", parameters: { Path: SKILL } }
        }
      }
    ])
  ).toBe(true)
  expect(
    verdict("antigravity", [
      { event: "step_update", step_update: { step_type: "text" } },
      { event: "result", result: { status: "SUCCESS", response: SKILL } }
    ])
  ).toBe(false)
  expect(selectHarness("antigravity").command).toBe("agy")
})

test("別のスキルの SKILL.md を読んでも発火にしない", () => {
  expect(
    verdict("grok", [
      {
        type: "tool_call",
        toolName: "read_file",
        rawInput: { target_file: "/home/u/.grok/skills/other/SKILL.md" }
      },
      { type: "end" }
    ])
  ).toBe(false)
})

test("Grok Build と Antigravity は、編集と実行を止めるモードで起動する", () => {
  const grok = selectHarness("grok")
  for (const args of [
    grok.evalArgs("q", undefined),
    grok.textArgs("p", undefined)
  ]) {
    expect(args.slice(args.indexOf("--permission-mode"))).toEqual([
      "--permission-mode",
      "plan"
    ])
  }
  const agy = selectHarness("antigravity")
  for (const args of [
    agy.evalArgs("q", undefined),
    agy.textArgs("p", undefined)
  ]) {
    expect(args.slice(args.indexOf("--mode"))).toEqual(["--mode", "plan"])
  }
  // Codex CLI は、読み取りだけのサンドボックスで起動する
  const codex = selectHarness("codex")
  for (const args of [
    codex.evalArgs("q", undefined),
    codex.textArgs("p", undefined)
  ]) {
    expect(args.join(" ")).toContain("-s read-only")
  }
})
