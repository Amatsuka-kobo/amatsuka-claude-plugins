import { type ExecFileSyncOptions, execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import esbuild from "esbuild"

const TSX_CLI = createRequire(import.meta.url).resolve("tsx/cli")
const PLUGIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
)

// .ts のソースをテストのプロセスごとに 1 度だけ esbuild でバンドルし、node で起動する
// (tsx 経由は 1 回 0.14 秒、バンドルした .mjs は 0.04 秒)。バンドルは毎回ソースから作るので、
// scripts/ のビルド出力が古くても影響しない。
// setup-agents.ts は import.meta.url からプラグインルートを求めるため、バンドルの置き場は
// 本番の scripts/ と同じ深さ(プラグインルート直下のディレクトリ)にする。
let outDir: string | null = null
const bundles = new Map<string, string>()

export function bundledScript(script: string): string {
  const cached = bundles.get(script)
  if (cached) return cached
  if (!outDir) {
    removeStaleBundles()
    const dir = fs.mkdtempSync(path.join(PLUGIN_ROOT, ".test-bundle-"))
    const cleanup = () => fs.rmSync(dir, { recursive: true, force: true })
    process.on("exit", cleanup)
    // SIGTERM で止められたときは exit が発火しないので、ここで後始末して終わる。bun test は終了時に exit を呼ばないので、下の removeStaleBundles が残りを消す。
    process.on("SIGTERM", () => {
      cleanup()
      process.exit(143)
    })
    outDir = dir
  }
  const outfile = path.join(
    outDir,
    `${bundles.size}-${path.basename(script, ".ts")}.mjs`
  )
  esbuild.buildSync({
    entryPoints: [script],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "error"
  })
  bundles.set(script, outfile)
  return outfile
}

// bun test は exit の後始末を呼ばずに終わり、.test-bundle-* を残す。次に作るときに古いものを消す。
// ponytail: 30 分より古いものだけを消す。同時に動く別のテストのバンドルを消さないため。WSL2 は時計の補正で Date.now() が進むので余裕を取る
function removeStaleBundles(): void {
  const limit = Date.now() - 30 * 60 * 1000
  for (const name of fs.readdirSync(PLUGIN_ROOT)) {
    if (!name.startsWith(".test-bundle-")) continue
    const dir = path.join(PLUGIN_ROOT, name)
    // 並行する別のテストのプロセスが先に消していることがある
    const stat = fs.statSync(dir, { throwIfNoEntry: false })
    if (stat !== undefined && stat.mtimeMs < limit) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}

// exit code・stdout/stderr の契約を検証するテスト用。opts で cwd / input / env を指定できる。
// .ts 以外(.mjs など)はバンドルせず tsx 経由で起動する。
export function runTs(
  script: string,
  args: string[] = [],
  opts: ExecFileSyncOptions = {}
): string {
  const argv = script.endsWith(".ts")
    ? [bundledScript(script), ...args]
    : [TSX_CLI, script, ...args]
  return execFileSync(process.execPath, argv, {
    encoding: "utf8",
    ...opts
  }) as string
}
