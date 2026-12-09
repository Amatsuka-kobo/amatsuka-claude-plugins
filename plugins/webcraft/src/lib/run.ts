const EVENTS = ["SessionStart", "SubagentStart", "PreToolUse"]
const MARK = "{{SKILLS_DIR}}"

// hook の標準入力から、標準出力へ書く 1 行を組み立てる。
// イベントが対象外のときと、入力か案内文を読めないか案内文が空のときは、空文字列を返す。
// PreToolUse では、firstInSession が true を返したときだけ組み立てる。
// SessionStart の出力をモデルに渡さない Grok Build 向けで、セッションごとに最初の1回だけ注入する。
export function run(
  stdin: string,
  readGuide: () => string,
  skillsDir: string,
  firstInSession: (sessionId: unknown) => boolean = () => false
): string {
  try {
    const input = JSON.parse(stdin) as {
      hook_event_name?: unknown
      session_id?: unknown
    } | null
    const event = input?.hook_event_name
    if (typeof event !== "string" || !EVENTS.includes(event)) return ""
    if (event === "PreToolUse" && !firstInSession(input?.session_id)) return ""
    // 置き換える値を関数で渡し、パスの中の $& などを置換パターンとして解釈させない。
    const body = readGuide().replaceAll(MARK, () => skillsDir)
    if (body.trim() === "") return ""
    return `${JSON.stringify({
      hookSpecificOutput: { hookEventName: event, additionalContext: body }
    })}\n`
  } catch {
    return ""
  }
}
