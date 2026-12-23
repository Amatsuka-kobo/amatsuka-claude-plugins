// hook 出力の組み立て。形式はファイル契約 §13 に従う。

// SessionStart・SubagentStart・PreToolUse の additionalContext の出力。
// content はモデルへ、systemMessage はユーザーの画面へ届く。
export function injectContext(
  content: string,
  systemMessage?: string,
  hookEventName:
    | "SessionStart"
    | "SubagentStart"
    | "PreToolUse" = "SessionStart"
): void {
  process.stdout.write(
    `${JSON.stringify({
      ...(systemMessage === undefined ? {} : { systemMessage }),
      hookSpecificOutput: {
        hookEventName,
        additionalContext: content
      }
    })}\n`
  )
}
