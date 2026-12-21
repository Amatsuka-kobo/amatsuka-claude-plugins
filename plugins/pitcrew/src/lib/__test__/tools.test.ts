import { expect, test } from "bun:test"
import path from "node:path"
import { isShellTool, writeTargets } from "../tools.js"

const ROOT = path.resolve("/project")
const abs = (rel: string) => path.join(ROOT, rel)

test("Claude Code の Write は全体の書き込み、Edit は部分の編集として返す", () => {
  expect(
    writeTargets(
      { tool_name: "Write", tool_input: { file_path: abs("docs/a.md") } },
      ROOT
    )
  ).toEqual([{ filePath: abs("docs/a.md"), whole: true }])
  expect(
    writeTargets(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: abs("docs/a.md"),
          old_string: "旧",
          new_string: "新"
        }
      },
      ROOT
    )
  ).toEqual([
    {
      filePath: abs("docs/a.md"),
      whole: false,
      oldString: "旧",
      newString: "新"
    }
  ])
})

test("Grok Build の write と search_replace を、同じ形で返す", () => {
  expect(
    writeTargets(
      { tool_name: "write", tool_input: { file_path: abs("docs/a.md") } },
      ROOT
    )
  ).toEqual([{ filePath: abs("docs/a.md"), whole: true }])
  expect(
    writeTargets(
      {
        tool_name: "search_replace",
        tool_input: {
          file_path: abs("docs/a.md"),
          old_string: "旧",
          new_string: "新"
        }
      },
      ROOT
    )
  ).toEqual([
    {
      filePath: abs("docs/a.md"),
      whole: false,
      oldString: "旧",
      newString: "新"
    }
  ])
})

test("Codex CLI の apply_patch は、作った・書き換えたファイルを cwd から解決して返す", () => {
  const command = [
    "*** Begin Patch",
    "*** Add File: docs/a.md",
    "+本文",
    "*** Update File: docs/b.md",
    "@@",
    "+足した行",
    "*** Delete File: docs/c.md",
    "*** Update File: docs/d.md",
    "*** Move to: docs/e.md",
    "@@",
    "+x",
    "*** End Patch"
  ].join("\n")
  expect(
    writeTargets(
      { tool_name: "apply_patch", cwd: ROOT, tool_input: { command } },
      path.resolve("/other")
    )
  ).toEqual([
    { filePath: abs("docs/a.md"), whole: true },
    { filePath: abs("docs/b.md"), whole: false },
    { filePath: abs("docs/e.md"), whole: false }
  ])
})

test("書き込みでないツールと、パスの無い入力は空の配列にする", () => {
  expect(
    writeTargets(
      { tool_name: "Bash", tool_input: { command: "*** Add File: a.md" } },
      ROOT
    )
  ).toEqual([])
  expect(writeTargets({ tool_name: "Write", tool_input: {} }, ROOT)).toEqual([])
  expect(
    writeTargets(
      { tool_name: "apply_patch", tool_input: { command: "echo x" } },
      ROOT
    )
  ).toEqual([])
  expect(writeTargets({}, ROOT)).toEqual([])
})

test("isShellTool は Bash と run_terminal_command を認める", () => {
  expect(isShellTool("Bash")).toBe(true)
  expect(isShellTool("run_terminal_command")).toBe(true)
  expect(isShellTool("Write")).toBe(false)
  expect(isShellTool(undefined)).toBe(false)
})
