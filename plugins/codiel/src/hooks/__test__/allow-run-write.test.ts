import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runTs } from "../../testing/run-ts.js"
import {
  advanceRunTo,
  patchState,
  SLUG,
  setupRun,
  statePathFor
} from "./helpers/guard-write-fixtures.js"

const HOOK = fileURLToPath(new URL("../allow-run-write.ts", import.meta.url))
const REPORT = `.codiel/runs/${SLUG}/subs/a/reports/fix-report-1.md`

function raw(cwd: string, filePath: unknown, extra = {}): string {
  return runTs(HOOK, [], {
    input: JSON.stringify({
      cwd,
      hook_event_name: "PermissionRequest",
      tool_name: "Write",
      tool_input: { file_path: filePath },
      ...extra
    })
  })
}

function allowed(cwd: string, filePath: string, extra = {}): boolean {
  const out = raw(cwd, filePath, extra)
  if (out === "") return false
  expect(JSON.parse(out)).toEqual({
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow" }
    }
  })
  return true
}

function run(): string {
  const root = setupRun()
  advanceRunTo(root, "implement")
  return root
}

function tmp(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arw-")))
}

// root で進めている run にする。記録を共有する別の作業ツリーの run には許可を出さない(#824)
function ownRun(root: string): string {
  patchState(root, () => {})
  return root
}

// `.codiel/runs` が別の作業ツリーを指す構成(#817)
function linkedRun(): string {
  const root = tmp()
  fs.mkdirSync(path.join(root, ".codiel"))
  fs.symlinkSync(
    path.join(run(), ".codiel/runs"),
    path.join(root, ".codiel/runs"),
    "dir"
  )
  return ownRun(root)
}

test.each([
  "Write",
  "Edit"
])("runs がリンクでも、run の報告への %s を許可する", (tool_name) => {
  const root = linkedRun()
  expect(allowed(root, path.join(root, REPORT), { tool_name })).toBe(true)
})

test("runs がリンクのとき、リンク先の実体のパスで書いても許可する", () => {
  const root = linkedRun()
  const real = fs.realpathSync(path.join(root, ".codiel/runs"))
  expect(allowed(root, path.join(real, SLUG, "reports/a.md"))).toBe(true)
})

test("runs がリンクでなくても、cwd がサブの worktree でも許可する", () => {
  const root = run()
  expect(allowed(root, path.join(root, REPORT))).toBe(true)
  const wt = path.join(root, ".codiel/worktrees", SLUG, "a")
  fs.mkdirSync(wt, { recursive: true })
  expect(allowed(wt, path.join(root, REPORT))).toBe(true)
})

test("人の判断待ちの run でも許可し、終わった run と run が無いときは許可しない", () => {
  const root = run()
  const file = path.join(root, REPORT)
  patchState(root, (s) => {
    s.status = "awaiting_human"
  })
  expect(allowed(root, file)).toBe(true)
  patchState(root, (s) => {
    s.status = "stopped"
  })
  expect(allowed(root, file)).toBe(false)
  const empty = tmp()
  expect(allowed(empty, path.join(empty, REPORT))).toBe(false)
})

test.each([
  `.codiel/runs/${SLUG}/state.json`,
  `.codiel/runs/${SLUG}/STATE.JSON`,
  `.codiel/runs/${SLUG}/subs/a/state.json`,
  `.codiel/runs/${SLUG}/subs/a/archive/1.json`,
  `.codiel/runs/${SLUG}`,
  ".codiel/runs/other/reports/a.md",
  `.codiel/runs/${SLUG}/../other/a.md`,
  ".codiel/config.json",
  "src/app.ts"
])("%s は許可しない", (rel) => {
  const root = linkedRun()
  expect(allowed(root, `${root}/${rel}`)).toBe(false)
})

test("run の中のリンクで実体が外へ出る書き込みは許可しない", () => {
  const root = run()
  const dir = path.join(root, ".codiel/runs", SLUG)
  const outside = tmp()
  fs.symlinkSync(outside, path.join(dir, "out"), "dir")
  expect(allowed(root, path.join(dir, "out/a.md"))).toBe(false)
  // 字句で畳むと中、実体を辿ると外になる
  expect(allowed(root, `${dir}/out/../a.md`)).toBe(false)
  // 指す先の無いリンク。書くと、リンクの先にファイルができる
  fs.symlinkSync(path.join(outside, "new.md"), path.join(dir, "dangling.md"))
  expect(allowed(root, path.join(dir, "dangling.md"))).toBe(false)
  fs.symlinkSync(path.join(outside, "none"), path.join(dir, "gone"), "dir")
  expect(allowed(root, path.join(dir, "gone/a.md"))).toBe(false)
})

test("run の中のリンクが state.json を指すときは許可しない", () => {
  const root = run()
  const link = path.join(root, ".codiel/runs", SLUG, "a.md")
  fs.symlinkSync(statePathFor(root, SLUG), link)
  expect(allowed(root, link)).toBe(false)
})

test("Write・Edit 以外のツールと plan モードでは許可しない", () => {
  const root = run()
  const file = path.join(root, REPORT)
  expect(allowed(root, file, { tool_name: "Bash" })).toBe(false)
  expect(allowed(root, file, { permission_mode: "plan" })).toBe(false)
})

test("内部エラーでは何も出さず、利用者への確認に任せる", () => {
  expect(raw(run(), 1)).toBe("")
  expect(runTs(HOOK, [], { input: "{" })).toBe("")
})

test(".codiel 自体がリンクでも許可する", () => {
  const root = tmp()
  fs.symlinkSync(path.join(run(), ".codiel"), path.join(root, ".codiel"), "dir")
  ownRun(root)
  expect(allowed(root, path.join(root, REPORT))).toBe(true)
})

test("runs のリンクの先が .codiel/runs でなければ許可しない", () => {
  // リポジトリに入れたリンクと偽の state で、.claude/ を run の記録に見せる形
  const root = tmp()
  fs.mkdirSync(path.join(root, ".codiel"))
  fs.mkdirSync(path.join(root, ".claude"))
  fs.copyFileSync(
    statePathFor(run(), SLUG),
    path.join(root, ".claude/state.json")
  )
  fs.symlinkSync("..", path.join(root, ".codiel/runs"), "dir")
  expect(allowed(root, path.join(root, ".claude/settings.json"))).toBe(false)
  expect(allowed(root, path.join(root, ".codiel/runs/.claude/a.md"))).toBe(
    false
  )
})

test("相対パスと ~ で始まるパスは許可しない", () => {
  const root = run()
  expect(allowed(root, REPORT)).toBe(false)
  expect(allowed(root, `~/../${REPORT}`)).toBe(false)
})

// Windows では \\ が区切りなので、この名前のリンクは作れない
test.skipIf(path.sep !== "/")(
  "名前に \\ を含むリンクを通る書き込みは許可しない",
  () => {
    const root = run()
    const dir = path.join(root, ".codiel/runs", SLUG)
    fs.symlinkSync(tmp(), path.join(dir, "a\\b"), "dir")
    expect(allowed(root, path.join(dir, "a\\b/x.md"))).toBe(false)
    fs.symlinkSync(statePathFor(root, SLUG), path.join(dir, "c\\d.md"))
    expect(allowed(root, path.join(dir, "c\\d.md"))).toBe(false)
  }
)

test("run の外のパスが、リンクで run の中を指すときは許可しない", () => {
  const root = run()
  const dir = path.join(root, ".codiel/runs", SLUG)
  fs.mkdirSync(path.join(root, ".claude"))
  fs.writeFileSync(path.join(dir, "s.json"), "{}")
  fs.symlinkSync(
    path.join(dir, "s.json"),
    path.join(root, ".claude/settings.json")
  )
  expect(allowed(root, path.join(root, ".claude/settings.json"))).toBe(false)
  fs.mkdirSync(path.join(dir, "src"))
  fs.symlinkSync(path.join(dir, "src"), path.join(root, "src"), "dir")
  expect(allowed(root, path.join(root, "src/app.ts"))).toBe(false)
})

test.skipIf(path.sep !== "/")(
  "ルートの名前に \\ があるとき、別の場所を run の記録と取り違えない",
  () => {
    const base = tmp()
    const root = path.join(base, "a\\b")
    fs.cpSync(run(), root, { recursive: true })
    const other = path.join(base, "a/b/.codiel/runs", SLUG)
    fs.mkdirSync(other, { recursive: true })
    expect(allowed(root, path.join(other, "x.md"))).toBe(false)
  }
)

test("指す先の無いリンクの後ろに .. があっても許可しない", () => {
  const root = run()
  const dir = path.join(root, ".codiel/runs", SLUG)
  fs.symlinkSync(path.join(tmp(), "none"), path.join(dir, "gone"))
  expect(allowed(root, `${dir}/gone/../a.md`)).toBe(false)
})

// Windows と、大小を区別しない FS で state.json と同じファイルになり得る綴り
test.each([
  "state.json::$DATA",
  "state.json.",
  "state.json ",
  "STATE~1.JSO",
  "subs/a/archive./1.json",
  "subs/a/archive /1.json",
  "\u017ftate.json"
])("%j は許可しない", (name) => {
  const root = run()
  expect(allowed(root, `${root}/.codiel/runs/${SLUG}/${name}`)).toBe(false)
})
