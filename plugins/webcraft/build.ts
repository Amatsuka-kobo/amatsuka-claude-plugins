import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const pluginDir = import.meta.dir
const repoRoot = path.resolve(pluginDir, "../..")
// 出力のコメントはカレントディレクトリからの相対パスで書かれるので、どこから実行しても同じにする
process.chdir(pluginDir)
const outdir = path.join(pluginDir, "scripts")

try {
  const result = await Bun.build({
    entrypoints: [path.join(pluginDir, "src/inject.ts")],
    outdir,
    naming: "inject.mjs",
    target: "node",
    format: "esm"
  })
  if (!result.success) {
    console.error("build failed: inject")
    for (const log of result.logs) console.error(String(log))
    process.exit(1)
  }
} catch (error) {
  console.error("build failed: inject")
  console.error(error)
  process.exit(1)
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
const file = path.join(outdir, "inject.mjs")
if (leakedPattern?.test(await readFile(file, "utf8"))) {
  console.error(`absolute path leaked into output: ${file}`)
  process.exit(1)
}
