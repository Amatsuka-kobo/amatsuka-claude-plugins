#!/usr/bin/env node
// 委譲の理由と作業内容を --input のファイルか stdin の JSON で受け取り、委譲先の定義を JSON の 1 行で返す。
// 終了コードは常に 0 とし、成否は ok で表す。

import fs from "node:fs"
import { projectDirOf, scanDefinitions } from "./lib/agents"
import { readConfig } from "./lib/config"
import { loadFragments, pluginRoot } from "./lib/fragments"
import { createJevAsk } from "./lib/jev"
import { pickDelegate } from "./lib/pick"
import { forkPreamble, standardPreamble } from "./lib/preamble"

function optionValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  const value = index === -1 ? undefined : argv[index + 1]
  return value === undefined || value.startsWith("--") ? undefined : value
}

function dirArg(argv: string[]): string {
  return optionValue(argv, "--dir") ?? process.cwd()
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString("utf8")
}

function fail(error: string, message: string): never {
  process.stdout.write(`${JSON.stringify({ ok: false, error, message })}\n`)
  process.exit(0)
}

try {
  const argv = process.argv.slice(2)
  const input = optionValue(argv, "--input")
  if (input === undefined && argv.includes("--input")) {
    fail("invalid-input", "--input: is required")
  }
  let raw: string
  try {
    raw =
      input === undefined ? await readStdin() : fs.readFileSync(input, "utf8")
  } catch (error) {
    fail(
      "invalid-input",
      error instanceof Error ? error.message : String(error)
    )
  }
  const projectDir = projectDirOf(process.env, dirArg(process.argv.slice(2)))
  const key = process.env.TYPESAFE_API_KEY?.trim() ?? ""
  const root = pluginRoot()
  const bundled = loadFragments(root, projectDir, "en")
  const output = await pickDelegate(raw, {
    definitions: scanDefinitions(projectDir),
    config: readConfig(projectDir),
    apiKey: key === "" ? undefined : key,
    createAsk: createJevAsk,
    forkEnabled: process.env.CLAUDE_CODE_FORK_SUBAGENT !== "0",
    standardCriteria: (roleId) =>
      (bundled.get(roleId)?.sections.get("## When to invoke") ?? []).join("\n"),
    preambles: {
      standard: (roleId, lang) =>
        standardPreamble(roleId, { pluginRoot: root, projectDir, lang }),
      fork: (roleId, lang) =>
        forkPreamble(roleId, { pluginRoot: root, projectDir, lang })
    }
  })
  process.stdout.write(`${JSON.stringify(output)}\n`)
} catch (error) {
  process.stdout.write(
    `${JSON.stringify({
      ok: false,
      error: "jev-failed",
      message: error instanceof Error ? error.message : String(error)
    })}\n`
  )
}
