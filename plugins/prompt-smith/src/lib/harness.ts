/**
 * Copyright 2026 amatsuka-koubou
 *
 * Licensed under the Apache License, Version 2.0.
 *
 * 評価スクリプトが起動するハーネスごとの違いをまとめる。
 * Claude Code 以外のハーネスは、利用者のスキルと設定を測定から切り離す指定を持たない。
 */

import { buildEvalArgs, buildTextArgs } from "./claude-cli.js"
import { DEFAULT_MODEL, DEFAULTS } from "./defaults.js"
import { TriggerDetector } from "./stream-parse.js"

export const HARNESS_NAMES = ["claude", "codex", "grok", "antigravity"] as const
export type HarnessName = (typeof HARNESS_NAMES)[number]

/** 1行ずつ受け取り、判定が確定したら true/false、確定していなければ null を返す。 */
export interface Detector {
  push(line: string): boolean | null
}

export interface Harness {
  name: HarnessName
  /** 起動するコマンド */
  command: string
  /** エラーの文面に出す呼び名 */
  label: string
  /** 評価用のスキルを置くディレクトリ(作業ディレクトリからの相対) */
  skillsDir: readonly string[]
  /** モデルの指定が無いときに渡すモデル。undefined ならハーネスの既定に任せる */
  defaultModel: string | undefined
  /** 1件の測定の時間切れの既定(秒) */
  defaultTimeout: number
  /** テキストの生成で、プロンプトを標準入力へ渡すか。false なら引数で渡す */
  textPromptOnStdin: boolean
  evalArgs(query: string, model: string | undefined): string[]
  textArgs(prompt: string, model: string | undefined): string[]
  detector(skillPrefix: string): Detector
}

// Claude Code 以外は、応答に20秒以上かかることがある。時間切れは「発火しない」と数えるので長めにする。
const OTHER_TIMEOUT = 120

function parse(line: string): Record<string, unknown> | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith("{")) return null
  try {
    const value: unknown = JSON.parse(trimmed)
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Claude Code 以外のハーネスは、スキルを専用のツールで読まない。
 * 評価用のスキルの SKILL.md を読むツールの呼び出しを、発火とみなす。
 */
function readsSkill(value: unknown, skillPrefix: string): boolean {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "")
  const at = text.indexOf(skillPrefix)
  return at !== -1 && text.indexOf("SKILL.md", at) !== -1
}

/** read が呼び出しの文面を返したら発火を調べ、done が真なら不発火で確定する。 */
function skillReadDetector(
  skillPrefix: string,
  read: (event: Record<string, unknown>) => unknown,
  done: (event: Record<string, unknown>) => boolean
): Detector {
  return {
    push(line) {
      const event = parse(line)
      if (!event) return null
      const call = read(event)
      if (call !== undefined && readsSkill(call, skillPrefix)) return true
      return done(event) ? false : null
    }
  }
}

const HARNESSES: Record<HarnessName, Harness> = {
  claude: {
    name: "claude",
    command: "claude",
    label: "claude -p",
    skillsDir: [".claude", "skills"],
    defaultModel: DEFAULT_MODEL,
    defaultTimeout: DEFAULTS.timeout,
    textPromptOnStdin: true,
    evalArgs: (query, model) => buildEvalArgs(query, model),
    textArgs: (_prompt, model) => buildTextArgs(model),
    detector: (skillPrefix) => new TriggerDetector(skillPrefix)
  },
  codex: {
    name: "codex",
    command: "codex",
    label: "codex exec",
    skillsDir: [".agents", "skills"],
    defaultModel: undefined,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "exec",
      "--json",
      ...codexCommon(model),
      query
    ],
    textArgs: (prompt, model) => ["exec", ...codexCommon(model), prompt],
    detector: (skillPrefix) =>
      skillReadDetector(
        skillPrefix,
        (event) => {
          const item = record(event.item)
          return item.type === "command_execution" ? item.command : undefined
        },
        (event) => event.type === "turn.completed" || event.type === "error"
      )
  },
  grok: {
    name: "grok",
    command: "grok",
    label: "grok -p",
    skillsDir: [".agents", "skills"],
    defaultModel: undefined,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "-p",
      query,
      "--output-format",
      "streaming-json",
      // 発火しない依頼でも作業を進めるので、ファイルの編集とコマンドの実行を止める。
      "--permission-mode",
      "plan",
      ...(model ? ["--model", model] : [])
    ],
    textArgs: (prompt, model) => [
      "-p",
      prompt,
      "--output-format",
      "plain",
      "--permission-mode",
      "plan",
      ...(model ? ["--model", model] : [])
    ],
    detector: (skillPrefix) =>
      skillReadDetector(
        skillPrefix,
        (event) =>
          event.type === "tool_call" &&
          (event.toolName === "read_file" ||
            event.toolName === "run_terminal_command")
            ? event.rawInput
            : undefined,
        (event) => event.type === "end"
      )
  },
  antigravity: {
    name: "antigravity",
    command: "agy",
    label: "agy -p",
    skillsDir: [".agents", "skills"],
    defaultModel: undefined,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "-p",
      query,
      "--output-format",
      "stream-json",
      "--mode",
      "plan",
      ...(model ? ["--model", model] : [])
    ],
    textArgs: (prompt, model) => [
      "-p",
      prompt,
      "--output-format",
      "text",
      "--mode",
      "plan",
      ...(model ? ["--model", model] : [])
    ],
    detector: (skillPrefix) =>
      skillReadDetector(
        skillPrefix,
        (event) => {
          const step = record(event.step_update)
          return event.event === "step_update" && step.step_type === "tool"
            ? record(step.tool_info).parameters
            : undefined
        },
        (event) => event.event === "result"
      )
  }
}

// セッションの記録を残さず、利用者の設定ファイルを読まない。認証は残る。
// 利用者のスキルとプラグインのスキルは切り離せない。
function codexCommon(model: string | undefined): string[] {
  return [
    "--ephemeral",
    "--ignore-user-config",
    "--skip-git-repo-check",
    "-s",
    "read-only",
    ...(model ? ["-m", model] : [])
  ]
}

let current: Harness = HARNESSES.claude

/** スクリプトの起動時に1回だけ呼ぶ。指定が無ければ Claude Code のままにする。 */
export function selectHarness(name: string | undefined): Harness {
  if (name === undefined) return current
  if (!(HARNESS_NAMES as readonly string[]).includes(name)) {
    throw new Error(`--harness must be one of: ${HARNESS_NAMES.join(", ")}`)
  }
  current = HARNESSES[name as HarnessName]
  return current
}

export function currentHarness(): Harness {
  return current
}

export const HARNESS_HELP = {
  flag: "--harness <name>",
  defaultValue: "claude",
  summary:
    `Harness to run: ${HARNESS_NAMES.join(", ")}. ` +
    "Other than claude, the user's own skills and settings are not isolated, " +
    `the default model is the harness default, and the default timeout is ${OTHER_TIMEOUT}s.`
} as const
