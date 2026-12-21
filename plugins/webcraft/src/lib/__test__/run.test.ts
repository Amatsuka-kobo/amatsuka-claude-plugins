import { expect, test } from "bun:test"
import { run } from "../run.js"

const guide = () =>
  "読む: {{SKILLS_DIR}}/frontend/SKILL.md と {{SKILLS_DIR}}/data/SKILL.md\n"
const input = (event: unknown) => JSON.stringify({ hook_event_name: event })

test.each([
  "SessionStart",
  "SubagentStart"
])("%s では目印をすべて絶対パスに置き換えて出力する", (event) => {
  const out = JSON.parse(run(input(event), guide, "/p/日本 語/skills"))
  expect(out).toEqual({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext:
        "読む: /p/日本 語/skills/frontend/SKILL.md と /p/日本 語/skills/data/SKILL.md\n"
    }
  })
})

test("置換パターンの文字を含むパスをそのまま埋め込む", () => {
  const out = JSON.parse(run(input("SessionStart"), guide, "/p/$&/$1"))
  expect(out.hookSpecificOutput.additionalContext).toContain(
    "/p/$&/$1/frontend/SKILL.md"
  )
})

test("出力は改行で終わる1行である", () => {
  expect(run(input("SessionStart"), guide, "/s")).toMatch(/^[^\n]+\n$/)
})

test.each([
  ["対象外のイベント", input("UserPromptSubmit")],
  ["イベント名が文字列でない", input(1)],
  ["イベント名が無い", "{}"],
  ["JSON が null", "null"],
  ["JSON が配列", "[]"],
  ["JSON が文字列", '"SessionStart"'],
  ["JSON として読めない", "not json"]
])("%s では何も出力しない", (_, stdin) => {
  expect(run(stdin, guide, "/s")).toBe("")
})

test("案内文を読めないときは何も出力しない", () => {
  const broken = () => {
    throw new Error("ENOENT")
  }
  expect(run(input("SessionStart"), broken, "/s")).toBe("")
})

test.each(["", " \n\t"])("案内文が空白だけのときは何も出力しない", (body) => {
  expect(run(input("SessionStart"), () => body, "/s")).toBe("")
})

const preToolUse = (sessionId: unknown) =>
  JSON.stringify({ hook_event_name: "PreToolUse", session_id: sessionId })

test("PreToolUse では、firstInSession が true を返したときだけ組み立てる", () => {
  const seen: unknown[] = []
  const first = (id: unknown) => {
    seen.push(id)
    return id === "s1"
  }
  const out = run(
    preToolUse("s1"),
    () => "案内 {{SKILLS_DIR}}",
    "/skills",
    first
  )
  expect(JSON.parse(out)).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      additionalContext: "案内 /skills"
    }
  })
  expect(run(preToolUse("s2"), () => "案内", "/skills", first)).toBe("")
  expect(seen).toEqual(["s1", "s2"])
})

test("PreToolUse は、firstInSession を渡さなければ何も組み立てない", () => {
  expect(run(preToolUse("s1"), () => "案内", "/skills")).toBe("")
})

test("SessionStart と SubagentStart では firstInSession を呼ばない", () => {
  const first = () => {
    throw new Error("呼ばない")
  }
  for (const event of ["SessionStart", "SubagentStart"])
    expect(
      run(JSON.stringify({ hook_event_name: event }), () => "案内", "/s", first)
    ).not.toBe("")
})
