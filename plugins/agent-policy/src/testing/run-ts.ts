import { afterAll } from "bun:test"
import { type ExecFileSyncOptions, execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isMainThread } from "node:worker_threads"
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

// bun test では process の exit イベントが発火しないので、afterAll で消す。
// テストが Worker の中でも読み込む。Worker は afterAll を登録できず、exit は発火する。
// 並列にしないとこのモジュールは次のファイルでも使われるので、消したバンドルを忘れて作り直せるようにする
if (isMainThread) afterAll(cleanup)
else process.on("exit", cleanup)

function cleanup(): void {
  if (!outDir) return
  fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5 })
  outDir = null
  bundles.clear()
}

export function bundledScript(script: string): string {
  const cached = bundles.get(script)
  if (cached) return cached
  if (!outDir) {
    removeStaleBundles()
    const dir = fs.mkdtempSync(path.join(PLUGIN_ROOT, ".test-bundle-"))
    // SIGTERM で止められたときは afterAll が動かないので、ここで後始末して終わる
    process.on("SIGTERM", () => {
      fs.rmSync(dir, { recursive: true, force: true })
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

// 強制終了と、並列にしない bun test では .test-bundle-* が残ることがある。次に作るときに古いものを消す。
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
