#!/usr/bin/env node
// フォルダの ARCHITECTURE.md の注入 hook。
//
// `paths.architecture` に挙げた文書のフォルダの中のファイルを Read・Write・Edit・NotebookEdit・Bash で
// 扱うとき、PreToolUse でその文書の本文を additionalContext に載せる。Bash はコマンド中の
// パスに見える語で判定する(lib/bash-paths.ts)。ルートの文書は
// inject-context が毎セッション注入するので、ここでは扱わない。
//
// 不変条件:
// 1. 同じ文書は、メインセッションとサブエージェントのそれぞれで 1 回だけ注入する。
//    注入した文書を `${CLAUDE_PLUGIN_DATA}/folder-injected/<session>__<agent>/` に記録する。
//    agent は入力の agent_id で、メインセッションは `main` とする。
// 2. 会話の圧縮(PostCompact)と、SessionStart の clear・compact で、その会話の記録を消す。
//    圧縮で本文が要約に吸われた後に、もう一度注入するためである。
// 3. 入れ子のフォルダでは、対象を含むフォルダの文書をすべて、外側から内側の順に載せる。
// 4. 出力の総文字数は additionalContext の上限に収める。文書ごとに上限を等分し、
//    ルートの文書と同じ縮退を当てる。
// 5. 実体が docRoot の中の通常のファイルでない文書(外を指す symlink など)は注入せず、
//    その会話で 1 回だけ警告を出す。
//
// 第 2 層(機構自身の動作)なのでフェイルオープンする。失敗したら何も出さず exit 0 で終える。
// データ領域が無い・書けないときは記録できないので、毎回注入する。

import { loadConfig } from "./lib/config.js"
import { injectContext } from "./lib/emit.js"
import {
  buildFolderContext,
  forget,
  markerDir,
  targetPaths
} from "./lib/folder-architecture.js"
import { readHookInput } from "./lib/hook-input.js"

try {
  const input = await readHookInput()
  const cwd =
    typeof input.cwd === "string" && input.cwd !== ""
      ? input.cwd
      : process.cwd()
  const event = process.argv[2] ?? input.hook_event_name
  const dir = markerDir(process.env, input)
  if (event === "PreToolUse") {
    const config = loadConfig(cwd)
    // フォルダの文書が無ければ、パスを調べずに終える。Bash の解析を全員に払わせない。
    const targets =
      config.folderArchitecturePaths.length === 0 ? [] : targetPaths(input, cwd)
    if (targets.length > 0) {
      // ルートの文書の注入から外したサブエージェントには、フォルダの文書も注入しない。
      // `claude --agent X` のメインセッションにも agent_type が入るので、agent_id で絞る。
      const excluded =
        typeof input.agent_id === "string" &&
        input.agent_id !== "" &&
        typeof input.agent_type === "string" &&
        config.excludeAgentTypes.includes(input.agent_type)
      if (!excluded) {
        const { content, warnings } = buildFolderContext(
          config,
          targets,
          dir,
          // Grok Build は、サブエージェントの中の呼び出しに subagent_type を付ける。
          [input.agent_id, input.subagent_type].some(
            (v) => typeof v === "string" && v !== ""
          )
        )
        // 警告は画面(systemMessage)へ出す。本文が無いときだけモデルにも渡す。
        // 上限に収めた本文の後ろに足すと、合計が上限を超える。
        const warning = warnings.map((w) => `metatron: ${w}`).join("\n")
        if (content !== null || warning !== "")
          injectContext(
            content ?? warning,
            warning === "" ? undefined : warning,
            "PreToolUse"
          )
      }
    }
  } else if (event === "PostCompact" || event === "SessionStart") {
    // SessionStart は hooks.json の matcher で clear・compact に絞る。
    forget(dir)
  }
} catch {
  // フェイルオープン。何も出力せず正常終了する。
}
