import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { readAntibody, writeAntibodyCreate } from "../lib/antibody-store.js"
import { sha256Hex } from "../lib/infection-store.js"
import { recurrenceKey } from "../lib/recurrence.js"
import { loadState, stateFilePath } from "../lib/state-store.js"
import { loadStats, saveStats, statsFilePath } from "../lib/stats-store.js"
import type { Antibody } from "../lib/types.js"
import { runTs } from "../testing/run-ts.js"

const HOOK = fileURLToPath(new URL("../inoculate.ts", import.meta.url))
const SESSION = "session-1"

function makeProject(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "raphael-inoculate-"))
}

function withProject(fn: (dir: string) => void): void {
  const dir = makeProject()
  try {
    fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function antibody(overrides: Partial<Antibody> = {}): Antibody {
  return {
    id: "ab-2026-0724-001",
    created: "2026-07-24",
    source: "manual",
    trigger: { event: "PreToolUse", tool: "Bash", pattern: "pnpm test" },
    status: "active",
    expires: "2099-08-23",
    body: "Run the focused test first.",
    ...overrides
  }
}

function runHook(dir: string, fixture: Record<string, unknown>): string {
  return runTs(HOOK, [], {
    input: JSON.stringify({
      cwd: dir,
      session_id: SESSION,
      hook_event_name: "PreToolUse",
      ...fixture
    }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir }
  })
}

function output(stdout: string): {
  hookSpecificOutput: { hookEventName: string; additionalContext: string }
} {
  return JSON.parse(stdout) as {
    hookSpecificOutput: { hookEventName: string; additionalContext: string }
  }
}

test("stats.json が無くても単一 match を注入し、発火状態を保存する", () => {
  withProject((dir) => {
    const value = antibody()
    writeAntibodyCreate(dir, value)

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test -- --run" }
      })
    )

    expect(result).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext:
          "[raphael:ab-2026-0724-001]\nRun the focused test first."
      }
    })
    expect(loadStats(dir).antibodies[value.id]).toEqual({
      fired: 1,
      last_fired: expect.any(String),
      misses: 0,
      last_miss: null
    })
    expect(readAntibody(dir, value.id)).not.toHaveProperty("stats")
    expect(loadState(dir, SESSION).injected).toEqual([
      {
        ts: expect.any(String),
        antibody_id: value.id,
        trigger_fingerprint: sha256Hex("Bash\0\0pnpm test -- --run"),
        recurrence_key: recurrenceKey("command-failure", "pnpm test -- --run")
      }
    ])
  })
})

test("Edit と Write の注入では recurrence_key が null になる", () => {
  withProject((dir) => {
    const edit = antibody({
      trigger: { event: "PreToolUse", tool: "Edit", pattern: "new value" }
    })
    const write = antibody({
      id: "ab-2026-0724-002",
      trigger: { event: "PreToolUse", tool: "Write", pattern: "new value" }
    })
    writeAntibodyCreate(dir, edit)
    writeAntibodyCreate(dir, write)

    runHook(dir, {
      tool_name: "Edit",
      tool_input: { file_path: "src/file.ts", new_string: "new value" }
    })
    runHook(dir, {
      tool_name: "Write",
      tool_input: { file_path: "src/file.ts", content: "new value" }
    })

    expect(loadState(dir, SESSION).injected).toEqual([
      expect.objectContaining({ antibody_id: edit.id, recurrence_key: null }),
      expect.objectContaining({ antibody_id: write.id, recurrence_key: null })
    ])
  })
})

test("複数 match を matcher 順序で注入し max_injections を守る", () => {
  withProject((dir) => {
    writeAntibodyCreate(
      dir,
      antibody({
        id: "ab-2026-0724-001",
        created: "2026-07-20",
        body: "old"
      })
    )
    writeAntibodyCreate(
      dir,
      antibody({
        id: "ab-2026-0724-002",
        created: "2026-07-24",
        body: "new"
      })
    )
    writeAntibodyCreate(
      dir,
      antibody({
        id: "ab-2026-0724-003",
        created: "2026-07-23",
        body: "limited"
      })
    )
    saveStats(dir, {
      schema_version: 1,
      antibodies: {
        "ab-2026-0724-001": {
          fired: 1,
          last_fired: "2026-07-20",
          misses: 0,
          last_miss: null
        }
      },
      distill: { last_nag_digest: null }
    })
    fs.mkdirSync(path.join(dir, ".claude"), { recursive: true })
    fs.writeFileSync(
      path.join(dir, ".claude", "raphael.local.md"),
      "---\nmax_injections: 2\n---\n"
    )

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    )

    expect(result.hookSpecificOutput.additionalContext).toBe(
      "[raphael:ab-2026-0724-001]\nold\n\n[raphael:ab-2026-0724-002]\nnew"
    )
    expect(loadStats(dir).antibodies).toMatchObject({
      "ab-2026-0724-001": { fired: 2 },
      "ab-2026-0724-002": { fired: 1 }
    })
    expect(loadStats(dir).antibodies["ab-2026-0724-003"]).toBeUndefined()
  })
})

test("沈黙の正しさ: non-match、抗体なし、不正 stdin、不正抗体、project 外 Edit/Write は完全無出力", () => {
  withProject((dir) => {
    writeAntibodyCreate(dir, antibody())
    expect(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm lint" }
      })
    ).toBe("")
    expect(
      runHook(dir, {
        tool_name: "Edit",
        tool_input: {
          file_path: path.join(path.dirname(dir), "outside.ts"),
          old_string: "pnpm",
          new_string: "test"
        }
      })
    ).toBe("")
    expect(
      runHook(dir, {
        tool_name: "Write",
        tool_input: {
          file_path: path.join(path.dirname(dir), "outside.ts"),
          content: "pnpm test"
        }
      })
    ).toBe("")
  })

  withProject((dir) => {
    expect(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    ).toBe("")
  })

  withProject((dir) => {
    fs.mkdirSync(path.join(dir, ".raphael", "antibodies"), { recursive: true })
    fs.writeFileSync(
      path.join(dir, ".raphael", "antibodies", "ab-2026-0724-001.md"),
      "invalid"
    )
    expect(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    ).toBe("")
  })

  expect(runTs(HOOK, [], { input: "not json" })).toBe("")
})

test("recordFires が投げても additionalContext を出し state 保存を試みる", () => {
  withProject((dir) => {
    const value = antibody()
    writeAntibodyCreate(dir, value)
    fs.mkdirSync(statsFilePath(dir))

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    )

    expect(result.hookSpecificOutput.additionalContext).toContain(value.body)
    expect(loadState(dir, SESSION).injected).toEqual([
      expect.objectContaining({
        antibody_id: value.id,
        recurrence_key: expect.stringMatching(/^[0-9a-f]{64}$/)
      })
    ])
  })
})

test("saveState が投げても additionalContext を出し fire を保存する", () => {
  withProject((dir) => {
    const value = antibody()
    writeAntibodyCreate(dir, value)
    fs.mkdirSync(stateFilePath(dir))

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    )

    expect(result.hookSpecificOutput.additionalContext).toContain(value.body)
    expect(loadStats(dir).antibodies[value.id]?.fired).toBe(1)
  })
})

test("recordFires と saveState の両方が投げても additionalContext を出す", () => {
  withProject((dir) => {
    const value = antibody()
    writeAntibodyCreate(dir, value)
    fs.mkdirSync(statsFilePath(dir))
    fs.mkdirSync(stateFilePath(dir))

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    )

    expect(result.hookSpecificOutput.additionalContext).toContain(value.body)
  })
})

test("expired active を best-effort で expired にし、confirmed の expiry は無視する", () => {
  withProject((dir) => {
    const expired = antibody({
      id: "ab-2026-0724-001",
      expires: "2000-01-01"
    })
    const confirmed = antibody({
      id: "ab-2026-0724-002",
      status: "confirmed",
      expires: "2000-01-01",
      body: "confirmed context"
    })
    writeAntibodyCreate(dir, expired)
    writeAntibodyCreate(dir, confirmed)

    const result = output(
      runHook(dir, {
        tool_name: "Bash",
        tool_input: { command: "pnpm test" }
      })
    )

    expect(readAntibody(dir, expired.id).status).toBe("expired")
    expect(result.hookSpecificOutput.additionalContext).toBe(
      "[raphael:ab-2026-0724-002]\nconfirmed context"
    )
  })
})

test("hooks.json は PreToolUse を inoculate script に結線し、起動に失敗しても止めない", () => {
  const hooksPath = fileURLToPath(
    new URL("../../hooks/hooks.json", import.meta.url)
  )
  const hooks = JSON.parse(fs.readFileSync(hooksPath, "utf8")) as {
    hooks: Record<
      string,
      Array<{
        matcher?: string
        hooks: Array<{ command: string; onFailure?: string }>
      }>
    >
  }

  // 1行の形そのものは agent-policy の launchers.test.ts が全プラグインで確かめる
  const [group, ...rest] = hooks.hooks.PreToolUse
  expect(rest).toEqual([])
  expect(group.matcher).toBe("Bash|Edit|Write")
  expect(group.hooks).toHaveLength(1)
  expect(group.hooks[0]).toMatchObject({
    type: "command",
    timeout: 15,
    onFailure: "continue"
  })
  expect(group.hooks[0].command).toContain(`bin/raphael-run" inoculate.mjs`)
})
