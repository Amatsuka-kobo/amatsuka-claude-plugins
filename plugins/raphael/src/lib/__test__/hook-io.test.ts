import { afterEach, expect, test, vi } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  logError,
  normalizeHookInput,
  readStdinSync,
  resolveProjectDir
} from "../hook-io.js"

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.CLAUDE_PROJECT_DIR
})

test("不正な stdin JSON は null を返す", () => {
  vi.spyOn(fs, "readFileSync").mockReturnValue("{")
  expect(readStdinSync()).toBeNull()
})

test("stdin JSON を HookInput として読み込む", () => {
  vi.spyOn(fs, "readFileSync").mockReturnValue(
    '{"session_id":"session-1","cwd":"/project","tool_name":"Bash"}'
  )
  expect(readStdinSync()).toMatchObject({
    session_id: "session-1",
    cwd: "/project",
    tool_name: "Bash"
  })
})

test("project directory は環境変数、stdin.cwd、process.cwd の順に選ぶ", () => {
  process.env.CLAUDE_PROJECT_DIR = "/from-env"
  expect(resolveProjectDir({ cwd: "/from-stdin" })).toBe("/from-env")

  delete process.env.CLAUDE_PROJECT_DIR
  expect(resolveProjectDir({ cwd: "/from-stdin" })).toBe("/from-stdin")
  expect(resolveProjectDir({})).toBe(process.cwd())
})

test("error log は .raphael/log/errors.log に追記する", () => {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "raphael-hook-io-"))
  try {
    logError(projectDir, "test-context", new Error("failure"))
    const log = fs.readFileSync(
      path.join(projectDir, ".raphael", "log", "errors.log"),
      "utf8"
    )
    expect(log).toContain("[test-context]")
    expect(log).toContain("failure")
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true })
  }
})

test("error log の書き込み失敗は握り潰す", () => {
  expect(() =>
    logError("\0", "test-context", new Error("failure"))
  ).not.toThrow()
})

test("Grok Build のツール名を Claude Code の名前に揃える", () => {
  expect(
    normalizeHookInput({ tool_name: "run_terminal_command" }).tool_name
  ).toBe("Bash")
  expect(normalizeHookInput({ tool_name: "write" }).tool_name).toBe("Write")
  expect(normalizeHookInput({ tool_name: "search_replace" }).tool_name).toBe(
    "Edit"
  )
  // 対応の無い名前と、名前の無い入力は変えない
  expect(normalizeHookInput({ tool_name: "read_file" }).tool_name).toBe(
    "read_file"
  )
  expect(normalizeHookInput({ tool_name: "Bash" }).tool_name).toBe("Bash")
  expect(normalizeHookInput({ prompt: "x" })).toEqual({ prompt: "x" })
})

test("readStdinSync は Grok Build のツール名を揃えて返す", () => {
  vi.spyOn(fs, "readFileSync").mockReturnValue(
    '{"tool_name":"run_terminal_command","tool_input":{"command":"ls"}}'
  )
  expect(readStdinSync()).toMatchObject({
    tool_name: "Bash",
    tool_input: { command: "ls" }
  })
})
