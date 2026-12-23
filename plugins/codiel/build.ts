import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const entries: Record<string, string> = {
  "guard-bash": "./src/hooks/guard-bash.ts",
  "guard-write": "./src/hooks/guard-write.ts",
  "allow-run-write": "./src/hooks/allow-run-write.ts",
  "stop-guard": "./src/hooks/stop-guard.ts",
  "codiel-state": "./src/codiel-state-cli.ts",
  "check-intent-env": "./src/check-intent-env.ts",
  "link-sub-issue": "./src/link-sub-issue.ts",
  backlog: "./src/backlog.ts",
  lib: "./src/hooks/lib.ts"
}

const pluginDir = import.meta.dir
const repoRoot = path.resolve(pluginDir, "../..")
// 出力のコメントはカレントディレクトリからの相対パスで書かれるので、どこから実行しても同じにする
process.chdir(pluginDir)
const outdir = path.join(pluginDir, "scripts")

for (const [name, entry] of Object.entries(entries)) {
  try {
    const result = await Bun.build({
      entrypoints: [path.join(pluginDir, entry)],
      outdir,
      naming: `${name}.mjs`,
      target: "node",
      format: "esm"
    })
    if (!result.success) {
      console.error(`build failed: ${name}`)
      for (const log of result.logs) console.error(String(log))
      process.exit(1)
    }
  } catch (error) {
    console.error(`build failed: ${name}`)
    console.error(error)
    process.exit(1)
  }
}

// Bun は CJS の依存の __filename を、ビルドした機械の絶対パスに置き換える。
// Windows では文字列の中で \\ にエスケープされるので、その形でも探す。ルートのディレクトリ(HOME=/ など)は外す。
// `.codiel/worktrees` が HOME=/work に当たらないよう、パスの直後が区切りか引用符のときだけ漏れとみなす
const roots = [repoRoot, os.homedir()].filter(
  (p) => p && path.parse(p).root !== p
)
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const leakedPattern =
  roots.length === 0
    ? null
    : new RegExp(
        `(?:${roots
          .flatMap((p) => [p, JSON.stringify(p).slice(1, -1)])
          .map(escapeRegExp)
          .join("|")})(?=[/\\\\"'\`])`
      )
let leaked = false
for (const name of Object.keys(entries)) {
  const file = path.join(outdir, `${name}.mjs`)
  const text = await readFile(file, "utf8")
  if (leakedPattern?.test(text)) {
    console.error(`absolute path leaked into output: ${file}`)
    leaked = true
  }
}
if (leaked) process.exit(1)
