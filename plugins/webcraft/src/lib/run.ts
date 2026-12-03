const EVENTS = ["SessionStart", "SubagentStart"]
const MARK = "{{SKILLS_DIR}}"

// hook の標準入力から、標準出力へ書く 1 行を組み立てる。
// イベントが対象外のときと、入力か案内文を読めないか案内文が空のときは、空文字列を返す。
export function run(
  stdin: string,
  readGuide: () => string,
  skillsDir: string
): string {
  try {
    const event = (JSON.parse(stdin) as { hook_event_name?: unknown } | null)
      ?.hook_event_name
    if (typeof event !== "string" || !EVENTS.includes(event)) return ""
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
