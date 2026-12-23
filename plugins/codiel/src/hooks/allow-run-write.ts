#!/usr/bin/env node
import path from "node:path"
import { findActiveRun } from "../codiel-state.js"
import {
  findMainRoot,
  hasDanglingLink,
  isUnder,
  pass,
  readStdin,
  resolvePhysicalPath
} from "./lib.js"

// 許可の確認が出る直前(PermissionRequest)に、進行中の run の記録への Write・Edit だけを許可する。
// `.codiel/runs` が作業ディレクトリの外を指すリンクだと、Claude Code は acceptEdits と auto でも
// 確認を出し、PreToolUse の allow では消せない(#817)。
// 許可しないときと判定できないときは何も出さず、利用者への確認に任せる。
try {
  const input = await readStdin()
  const filePath = input.tool_input?.file_path
  if (input.tool_name !== "Write" && input.tool_name !== "Edit") pass()
  if (input.permission_mode === "plan" || !filePath) pass()
  // 相対パスと `~` は、Claude Code と同じ基準で解けるとは限らない
  if (!path.isAbsolute(filePath)) pass()
  // resolvePhysicalPath は `\` も区切りとして読む。Windows 以外では名前に使える字なので、実体を取り違える
  if (path.sep === "/" && filePath.includes("\\")) pass()

  const cwd = input.cwd ?? process.cwd()
  const mainRoot = findMainRoot(cwd)
  const run = findActiveRun(mainRoot)
  if (!run) pass()

  const runDir = resolvePhysicalPath(mainRoot, run.dir)
  // リポジトリに入れたリンクと偽の state.json で、`.claude/` などを run の記録に見せられないようにする
  const recordDir = path.join(".codiel", "runs", path.basename(run.dir))
  if (!runDir.endsWith(path.sep + recordDir)) pass()
  // `..` の解き方が、字句で畳むときと実体を辿るときで違うので、両方が run の中にあるときだけ許可する
  const abs = path.resolve(cwd, filePath)
  const allowed = [filePath, abs].every((p) => {
    const real = resolvePhysicalPath(cwd, p)
    const rel = path.relative(runDir, real)
    return (
      rel !== "" &&
      isUnder(real, runDir) &&
      // state.json とサブの archive/*.json は codiel-state だけが書く。綴りの大小を区別しない FS にも当てる
      !/(^|[/\\])(state\.json|archive[/\\][^/\\]+\.json)$/i.test(rel) &&
      !hasDanglingLink(real)
    )
  })
  if (allowed)
    process.stdout.write(
      `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PermissionRequest",
          decision: { behavior: "allow" }
        }
      })}\n`
    )
} catch {
  pass()
}
