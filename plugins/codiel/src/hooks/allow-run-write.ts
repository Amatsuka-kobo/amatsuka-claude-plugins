#!/usr/bin/env node
import path from "node:path"
import { findActiveRun } from "../codiel-state.js"
import {
  findMainRoot,
  hasDanglingLink,
  isUnder,
  pass,
  readStdin,
  resolvePhysicalPath,
  STATE_JSON_PATH_RE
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
  // 相対パスと `~` は、Claude Code と同じ基準で解けるとは限らない。`..` は、字句で畳むときと実体を辿るときで
  // 行き先が違う。どちらも Write・Edit の普段のパスには出ないので、利用者への確認に任せる
  if (!path.isAbsolute(filePath) || /(^|[/\\])\.\.([/\\]|$)/.test(filePath))
    pass()
  const cwd = input.cwd ?? process.cwd()
  // resolvePhysicalPath は `\` も区切りとして読む。Windows 以外では名前に使える字なので、実体を取り違える
  if (path.sep === "/" && `${cwd}${filePath}`.includes("\\")) pass()

  const mainRoot = findMainRoot(cwd)
  const run = findActiveRun(mainRoot)
  if (!run) pass()

  // 指定されたパスと実体の両方が、`.codiel/runs/<slug>/` という名前の場所にあることを求める。
  // リポジトリに入れたリンクで、`.claude/settings.json` などを run の記録に見せられないようにする
  const recordDir = path.join(".codiel", "runs", path.basename(run.dir))
  const runDir = resolvePhysicalPath(mainRoot, run.dir)
  const abs = path.normalize(filePath)
  const real = resolvePhysicalPath(cwd, abs)
  const allowed =
    runDir.endsWith(path.sep + recordDir) &&
    abs.includes(path.sep + recordDir + path.sep) &&
    real !== runDir &&
    isUnder(real, runDir) &&
    !STATE_JSON_PATH_RE.test(real) &&
    // Windows では `state.json::$DATA`・`state.json.`・`STATE~1.JSO` も state.json を指す
    !/:|~\d|[. ]([/\\]|$)/.test(path.relative(runDir, real)) &&
    !hasDanglingLink(real)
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
