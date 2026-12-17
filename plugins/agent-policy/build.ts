import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const entries: Record<string, string> = {
  "delegation-gate": "./src/hooks/delegation-gate.ts",
  "session-start": "./src/hooks/session-start.ts",
  "setup-agents": "./src/setup-agents.ts"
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
// Windows では文字列の中で \\ にエスケープされるので、その形でも探す。ルートのホームディレクトリ(HOME=/)は外す
const home = os.homedir()
const roots = [
  repoRoot,
  ...(home && path.parse(home).root !== home ? [home] : [])
]
const leakedPaths = roots.flatMap((p) => [p, JSON.stringify(p).slice(1, -1)])
let leaked = false
for (const name of Object.keys(entries)) {
  const file = path.join(outdir, `${name}.mjs`)
  const text = await readFile(file, "utf8")
  if (leakedPaths.some((p) => text.includes(p))) {
    console.error(`absolute path leaked into output: ${file}`)
    leaked = true
  }
}
if (leaked) process.exit(1)
