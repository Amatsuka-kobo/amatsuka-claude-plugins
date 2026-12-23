import { afterAll } from "bun:test"
import {
  type ExecFileOptions,
  type ExecFileSyncOptions,
  execFile,
  execFileSync
} from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import esbuild from "esbuild"

const TSX_CLI = createRequire(import.meta.url).resolve("tsx/cli")

const execFileAsync = promisify(execFile)

// tsx 経由の起動は 1 回 0.14 秒かかるので、.ts はテストのプロセスごとに 1 度だけ
// esbuild(target node22)でバンドルし、node で起動する(0.04 秒)。本番の build.ts は Bun.build なので、バンドラーはテスト用に別のものを使っている。
// metatron のソースは import.meta.url からプラグインルートを求めるため、バンドルは
// 本番の scripts/*.mjs と同じ深さ(プラグインルート直下のディレクトリ)に置く。
// CLI だけは paths.ts が basename で本番のバンドルを判定するので、本番と同じ名前にする。
const PLUGIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
)
const OUT_NAMES: Record<string, string> = { "metatron-cli": "metatron" }
let outDir: string | null = null
const bundles = new Map<string, string>()

// bun test では process の exit イベントが発火しないので、afterAll で消す。
// 並列にしないとこのモジュールは次のファイルでも使われるので、消したバンドルを忘れて作り直せるようにする
afterAll(() => {
  if (!outDir) return
  fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5 })
  outDir = null
  bundles.clear()
})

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

function bundledScript(script: string): string {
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
  const base = path.basename(script, ".ts")
  const outfile = path.join(outDir, `${OUT_NAMES[base] ?? base}.mjs`)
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

/**
 * PATH の node の実行ファイルのパス。node が PATH に無いときは null。
 * bun は NODE_OPTIONS の --import を読まないので、故障注入する子プロセスは node で起動する
 */
export const NODE_EXEC_PATH: string | null =
  process.versions.bun === undefined ? process.execPath : findNode()

function findNode(): string | null {
  try {
    return execFileSync("node", ["-p", "process.execPath"], {
      encoding: "utf8"
    }).trim()
  } catch {
    // CI(LAUNCHERS_REQUIRE_ALL_RUNTIMES=1)では node が無ければ飛ばさずに失敗させる
    if (process.env.LAUNCHERS_REQUIRE_ALL_RUNTIMES === "1") {
      throw new Error("PATH に node が無い")
    }
    return null
  }
}

// NODE_OPTIONS を伴う呼び出しは node で起動する。
// NODE_OPTIONS を使わない呼び出しは bun test では Bun で動く。Node での検査は #508 の CI で行う。
function runtime(env: NodeJS.ProcessEnv | undefined): string {
  if (!env?.NODE_OPTIONS) return process.execPath
  if (NODE_EXEC_PATH === null) throw new Error("PATH に node が無い")
  return NODE_EXEC_PATH
}

// --import などの node オプション(NODE_OPTIONS)を伴う呼び出しは、故障注入が
// モジュール解決(src の URL)に依存するためバンドルせず tsx で起動する。
function command(
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv | undefined
): string[] {
  if (script.endsWith(".ts") && !env?.NODE_OPTIONS) {
    return [bundledScript(script), ...args]
  }
  return [TSX_CLI, script, ...args]
}

// TypeScript ソースを tsx 経由で子プロセス実行する(ビルド前でもテストできるようにするため)。
// exit code・stdout/stderr の契約を検証するテスト用。opts で cwd / input / env を指定できる。
// plugins/gh-utility/src/testing/run-ts.ts と同型(プラグイン間でソースを共有しないため複製)。
export function runTs(
  script: string,
  args: string[] = [],
  opts: ExecFileSyncOptions = {}
): string {
  return execFileSync(runtime(opts.env), command(script, args, opts.env), {
    encoding: "utf8",
    ...opts
  }) as string
}

// 同じものの Promise 版。Promise.all で複数プロセスを同時に走らせ、
// ロックの相互排除(設計書 §13-1 の G14)を検証するために使う。
export async function runTsAsync(
  script: string,
  args: string[] = [],
  opts: ExecFileOptions = {}
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(
    runtime(opts.env),
    command(script, args, opts.env),
    { encoding: "utf8", ...opts }
  )
  return { stdout: String(stdout), stderr: String(stderr) }
}
