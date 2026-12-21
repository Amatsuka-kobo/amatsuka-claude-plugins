import fs from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const entries: Record<string, string> = {
  "capture-subagent-stop": "./src/hooks/capture-subagent-stop.ts",
  "capture-post-tool-use": "./src/hooks/capture-post-tool-use.ts",
  "inject-pre-tool-use": "./src/hooks/inject-pre-tool-use.ts",
  "inject-stop": "./src/hooks/inject-stop.ts",
  serve: "./src/server/serve.ts",
  watch: "./src/tui/main.ts"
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

// ブラウザビューアの UI はバンドルせず、serve.mjs の隣に置いて実行時に読む
// (tsx 直実行のテストとバンドル実行で同じ読み込みコードを使うため)
fs.copyFileSync("./src/server/ui.html", "./scripts/ui.html")

// Bun は CJS の依存の __filename を、ビルドした機械の絶対パスに置き換える。
// Windows では文字列の中で \\ にエスケープされるので、その形でも探す。ルートのディレクトリ(HOME=/ など)は外す。
// パスの直後が区切りか引用符のときだけ漏れとみなす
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
