// プロジェクトの CLAUDE.md に書かれた @メンションを読む。
//
// ARCHITECTURE の本文は SessionStart・SubagentStart の hook が注入するので、CLAUDE.md に
// `@ARCHITECTURE.md` が残っていると本文が二重に読み込まれる。その行が残っているかの判定に使う。
// 判定の対象は docRoot の CLAUDE.md と .claude/CLAUDE.md だけである。
// 他のファイル経由の import・CLAUDE.local.md・親ディレクトリの CLAUDE.md は見ない。

import fs from "node:fs"
import path from "node:path"

/** @メンションを探す CLAUDE.md の置き場(docRoot からの相対パス)。 */
export const CLAUDE_MD_CANDIDATES = ["CLAUDE.md", ".claude/CLAUDE.md"] as const

function readOrNull(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8")
  } catch {
    return null
  }
}

// Claude Code が import として読む `@<パス>` を集める。
// コードフェンス・インラインコード・HTML コメントの中は import にならないので数えない。
// 行の途中・箇条書きの中の `@<パス>` は import になるので数える。
function mentions(text: string): Set<string> {
  const found = new Set<string>()
  const withoutComments = text
    .replace(/^\uFEFF/, "")
    // インラインコードの中の `<!--` は始まりにならないので、コードの範囲はそのまま残す。
    .replace(/`[^`\n]*`|<!--[\s\S]*?-->/g, (m) => (m[0] === "`" ? m : " "))
  let fence: { char: string; length: number } | null = null
  for (const line of withoutComments.split(/\r?\n/)) {
    // 箇条書きの中のフェンスは 4 文字以上下がるので、字下げの深さは問わない。
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)
    if (marker) {
      const char = marker[1][0]
      const length = marker[1].length
      if (fence === null) fence = { char, length }
      // 閉じのフェンスは info string を持たない(CommonMark)。
      else if (
        char === fence.char &&
        length >= fence.length &&
        line.trim() === marker[1]
      )
        fence = null
      continue
    }
    if (fence !== null) continue
    const outsideCode = line.replace(/`[^`]*`/g, " ")
    for (const match of outsideCode.matchAll(/(?:^|\s)@(\S+)/g)) {
      const token = match[1].replace(/[.,;:)\]、。」]+$/, "")
      if (token !== "") found.add(path.posix.normalize(token))
    }
  }
  return found
}

/** docRoot からの相対パスで表した、どちらかの CLAUDE.md に書かれている @メンション。 */
export function existingMentions(docRoot: string): Set<string> {
  const existing = new Set<string>()
  for (const rel of CLAUDE_MD_CANDIDATES) {
    const text = readOrNull(path.join(docRoot, rel))
    if (text === null) continue
    for (const m of mentions(text)) {
      // .claude/CLAUDE.md の `../docs/A.md` は docRoot の `docs/A.md` を指す。
      existing.add(
        rel === "CLAUDE.md" ? m : path.posix.normalize(`.claude/${m}`)
      )
    }
  }
  return existing
}
