import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { targetPaths } from "../folder-architecture.js"

// 実体のパスで比べるため、一時ディレクトリを realpath で解決して使う。
const root = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "metatron-target-"))
)
fs.mkdirSync(path.join(root, "pkg"))
fs.writeFileSync(path.join(root, "pkg", "a.ts"), "")
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

const A = path.join(root, "pkg", "a.ts")

test("Claude Code のツールは file_path と notebook_path からパスを得る", () => {
  expect(
    targetPaths({ tool_name: "Read", tool_input: { file_path: A } }, root)
  ).toEqual([A])
  expect(
    targetPaths(
      { tool_name: "NotebookEdit", tool_input: { notebook_path: "pkg/a.ts" } },
      root
    )
  ).toEqual([A])
})

test("Grok Build の read_file は target_file から、run_terminal_command はコマンドからパスを得る", () => {
  expect(
    targetPaths(
      { tool_name: "read_file", tool_input: { target_file: A } },
      root
    )
  ).toEqual([A])
  expect(
    targetPaths(
      {
        tool_name: "run_terminal_command",
        tool_input: { command: "cat pkg/a.ts" }
      },
      root
    )
  ).toEqual([A])
})

test("Codex CLI の apply_patch は、パッチの文面のパスを得る", () => {
  const command = [
    "*** Begin Patch",
    "*** Update File: pkg/a.ts",
    "@@",
    "+x",
    "*** End Patch"
  ].join("\n")
  expect(
    targetPaths({ tool_name: "apply_patch", tool_input: { command } }, root)
  ).toEqual([A])
  // ほかのツールの command は、パッチとして読まない
  expect(
    targetPaths({ tool_name: "Write", tool_input: { command } }, root)
  ).toEqual([])
})
