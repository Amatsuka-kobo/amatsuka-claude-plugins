// `init-config`: metatron.config.json が無ければ最小の設定を作る。
// `move-architecture`: 移動を促す警告の候補(get config の migrationCandidates)を正本の
// ARCHITECTURE.md へ移し、paths.architecture に挙げていればそこから外す。

import fs from "node:fs"
import path from "node:path"
import { loadConfig } from "../lib/config.js"
import { stringFlag } from "./args.js"
import {
  emitResult,
  emitWriteFailure,
  messageOf,
  noteWarnings
} from "./output.js"

export interface ConfigFileContext {
  flags: Record<string, string | true>
  cwd: string
}

// codiel は metatron.config.json の有無で metatron の利用を判定する。既定のまま使う
// プロジェクトにも目印を残すため、無ければ最小の設定を作る。既存の設定は上書きしない。
export function runInitConfig(ctx: ConfigFileContext): void {
  const command = "init-config"
  const config = loadConfig(ctx.cwd)
  noteWarnings(config.warnings)
  let configCreated: boolean
  try {
    configCreated = createConfigIfMissing(config.configPath)
  } catch (error) {
    emitWriteFailure(command, "write_failed", messageOf(error), {
      written: false
    })
    return
  }
  emitResult(command, {
    ok: true,
    written: configCreated,
    configPath: config.configPath,
    configCreated,
    warnings: config.warnings
  })
}

// 作れたら true、既にあれば false を返す。作った後の書き込みに失敗したら、作ったファイルを消して投げる。
export function createConfigIfMissing(configPath: string): boolean {
  let fd: number
  try {
    fd = fs.openSync(configPath, "wx")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
    throw error
  }
  try {
    fs.writeFileSync(fd, '{\n  "version": 1\n}\n')
  } catch (error) {
    fs.closeSync(fd)
    fs.rmSync(configPath, { force: true })
    throw error
  }
  fs.closeSync(fd)
  return true
}

function toPosix(value: string): string {
  return value.split(path.sep).join("/")
}

// paths.architecture から 1 件を外した設定の本文を返す。外すものが無ければ null。
// 文字列の 1 件を外したら paths.architecture を消し、空になった paths も消す。
function withoutFolder(
  raw: string,
  docRoot: string,
  target: string
): string | null {
  const parsed = JSON.parse(raw) as Record<string, unknown>
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return null
  // 未知の version の設定は読めないものとして扱う(契約 §2)。書き換えずに残す。
  if (parsed.version !== undefined && parsed.version !== 1) return null
  const paths = parsed.paths as Record<string, unknown> | undefined
  if (typeof paths !== "object" || paths === null || Array.isArray(paths))
    return null
  const value = paths.architecture
  const matches = (item: unknown): boolean =>
    typeof item === "string" &&
    path.resolve(docRoot, item.replace(/\\/g, "/")) === target
  if (typeof value === "string") {
    if (!matches(value)) return null
    delete paths.architecture
  } else if (Array.isArray(value)) {
    const rest = value.filter((item) => !matches(item))
    if (rest.length === value.length) return null
    if (rest.length === 0) delete paths.architecture
    else paths.architecture = rest
  } else {
    return null
  }
  if (Object.keys(paths).length === 0) delete parsed.paths
  return `${JSON.stringify(parsed, null, 2)}\n`
}

export function runMoveArchitecture(ctx: ConfigFileContext): void {
  const command = "move-architecture"
  const config = loadConfig(ctx.cwd)
  noteWarnings(config.warnings)
  const from = stringFlag(ctx.flags, "from")
  if (from === undefined) {
    emitWriteFailure(
      command,
      "invalid_option",
      "--from <相対パス> が必要です。"
    )
    return
  }
  const fromRelative = toPosix(
    path.relative(config.docRoot, path.resolve(config.docRoot, from))
  )
  // 移せるのは移動を促す警告の候補だけである。任意のファイルを正本に入れ替えさせない。
  if (!config.migrationCandidates.includes(fromRelative)) {
    emitWriteFailure(
      command,
      "not_a_candidate",
      `${fromRelative} は移動の候補ではありません。候補: ${config.migrationCandidates.join("・") || "無し"}`,
      { written: false, candidates: config.migrationCandidates }
    )
    return
  }
  if (fs.existsSync(config.architecturePath)) {
    emitWriteFailure(
      command,
      "architecture_exists",
      `${config.architectureRelative} が既にあります。中身を突き合わせて 1 つにまとめてから、移動の元を消してください。`,
      { written: false }
    )
    return
  }
  const source = path.resolve(config.docRoot, fromRelative)
  // 設定から外すのは移した後に行う。設定を先に書き換えて移動に失敗すると、文書の保護が外れる。
  let nextConfig: string | null = null
  try {
    if (fs.existsSync(config.configPath)) {
      nextConfig = withoutFolder(
        fs.readFileSync(config.configPath, "utf8"),
        config.docRoot,
        source
      )
    }
  } catch {
    // 設定が壊れていれば書き換えない。移動だけを行う。
    nextConfig = null
  }
  // 実体の中身を正本へ写してから元を消す。rename だと相対パスの symlink がリンクのまま移って切れる。
  // COPYFILE_EXCL で、確かめた後に正本が作られていても上書きしない。
  try {
    fs.copyFileSync(source, config.architecturePath, fs.constants.COPYFILE_EXCL)
  } catch (error) {
    emitWriteFailure(command, "write_failed", messageOf(error), {
      written: false
    })
    return
  }
  try {
    fs.unlinkSync(source)
  } catch (error) {
    emitWriteFailure(
      command,
      "source_remove_failed",
      `文書は ${config.architectureRelative} へ写しましたが、元の ${fromRelative} を消せませんでした: ${messageOf(error)}`,
      { written: true, from: fromRelative, to: config.architectureRelative }
    )
    return
  }
  let configUpdated = false
  if (nextConfig !== null) {
    try {
      fs.writeFileSync(config.configPath, nextConfig)
      configUpdated = true
    } catch (error) {
      emitWriteFailure(
        command,
        "config_write_failed",
        `文書は ${config.architectureRelative} へ移しましたが、${config.configPath} の paths.architecture から ${fromRelative} を外せませんでした: ${messageOf(error)}`,
        { written: true, from: fromRelative, to: config.architectureRelative }
      )
      return
    }
  }
  // 移す前の移動の警告を返さないよう、移した後の設定で警告を取り直す。
  const after = loadConfig(ctx.cwd)
  emitResult(command, {
    ok: true,
    written: true,
    from: fromRelative,
    to: config.architectureRelative,
    configUpdated,
    warnings: after.warnings
  })
}
