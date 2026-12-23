// `init-config`: metatron.config.json が無ければ最小の設定を作り、--document があればその値を書く。
// `move-architecture`: 移動を促す警告の候補(get config の migrationCandidates)を正本の
// ARCHITECTURE.md へ移し、paths.architecture に挙げていればそこから外す。

import fs from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "../lib/atomic-write.js"
import {
  DOCUMENT_NAMES,
  type DocumentName,
  isDocumentName,
  loadConfig,
  readConfigText,
  SUPPORTED_VERSION
} from "../lib/config.js"
import { pathInside, realFileInside } from "../lib/inside-root.js"
import { stringFlag } from "./args.js"
import { outsideDocumentMessage } from "./input.js"
import {
  EXIT_USAGE,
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
// プロジェクトにも目印を残すため、無ければ最小の設定を作る。既存の設定は、--document を
// 渡されたときだけ document を書き換える。
export function runInitConfig(ctx: ConfigFileContext): void {
  const command = "init-config"
  const document = stringFlag(ctx.flags, "document")
  if (document !== undefined && !isDocumentName(document)) {
    emitWriteFailure(
      command,
      "invalid_option",
      `--document には ${DOCUMENT_NAMES.join("・")} のどれかを渡してください(受領: ${JSON.stringify(document)})。`,
      { written: false },
      EXIT_USAGE
    )
    return
  }
  const { configPath, docRoot, warnings } = loadConfig(ctx.cwd)
  let configCreated: boolean
  let configUpdated = false
  try {
    configCreated = createConfigIfMissing(configPath, document)
    if (!configCreated && document !== undefined)
      configUpdated = writeDocument(configPath, docRoot, document)
  } catch (error) {
    noteWarnings(warnings)
    emitWriteFailure(
      command,
      error instanceof InvalidConfigError ? "invalid_config" : "write_failed",
      messageOf(error),
      { written: false }
    )
    return
  }
  // 書いた後の設定で読み直す。書く前の警告と document を返さない。
  const after = loadConfig(ctx.cwd)
  noteWarnings(after.warnings)
  emitResult(command, {
    ok: true,
    written: configCreated || configUpdated,
    configPath,
    configCreated,
    document: after.document,
    warnings: after.warnings
  })
}

class InvalidConfigError extends Error {}

// 既存の設定の document だけを書き換える。書き換えたら true、既に同じ値なら false を返す。
function writeDocument(
  configPath: string,
  docRoot: string,
  document: DocumentName
): boolean {
  let raw: string
  let parsed: unknown
  try {
    raw = readConfigText(configPath, docRoot)
    parsed = JSON.parse(raw)
  } catch {
    throw new InvalidConfigError(
      `${configPath} を JSON として読めないか、実体がそのフォルダの中の通常のファイルでないため、書き換えません。中身を直してからやり直してください。`
    )
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new InvalidConfigError(
      `${configPath} のトップレベルがオブジェクトでないため、書き換えません。中身を直してからやり直してください。`
    )
  const source = parsed as Record<string, unknown>
  if (source.version !== undefined && source.version !== SUPPORTED_VERSION)
    throw new InvalidConfigError(
      `${configPath} の version(${JSON.stringify(source.version)})が未知のため、書き換えません。metatron を更新するか、version を ${SUPPORTED_VERSION} に直してからやり直してください。`
    )
  if (source.document === document) return false
  source.document = document
  const text = `${JSON.stringify(source, null, indentOf(raw))}\n`
  writeFileAtomic(
    configPath,
    raw.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text
  )
  return true
}

// 作れたら true、既にあれば false を返す。作った後の書き込みに失敗したら、作ったファイルを消して投げる。
// 同名の何か(切れた symlink など)があって読めないときは、作れないものとして投げる。
export function createConfigIfMissing(
  configPath: string,
  document?: DocumentName
): boolean {
  let fd: number
  try {
    fd = fs.openSync(configPath, "wx")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    if (fs.existsSync(configPath)) return false
    throw new Error(
      `${configPath} に読めないもの(切れた symlink など)があるため、設定ファイルを作れません。`
    )
  }
  try {
    const body = { version: SUPPORTED_VERSION, document }
    fs.writeFileSync(fd, `${JSON.stringify(body, null, 2)}\n`)
  } catch (error) {
    try {
      fs.closeSync(fd)
    } catch {
      // 閉じられなくても、元のエラーを優先して投げる。
    }
    fs.rmSync(configPath, { force: true })
    throw error
  }
  fs.closeSync(fd)
  return true
}

function toPosix(value: string): string {
  return value.split(path.sep).join("/")
}

// 元の字下げ(スペースの数かタブ)を読む。整形を保って書き戻すため。
function indentOf(raw: string): string | number {
  const match = /\n([ \t]+)"/.exec(raw)
  if (match === null) return 2
  return match[1].startsWith("\t") ? "\t" : match[1].length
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
  return `${JSON.stringify(parsed, null, indentOf(raw))}\n`
}

export function runMoveArchitecture(ctx: ConfigFileContext): void {
  const command = "move-architecture"
  const config = loadConfig(ctx.cwd)
  const from = stringFlag(ctx.flags, "from")
  if (from === undefined) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "invalid_option",
      "--from <相対パス> が必要です。",
      {},
      EXIT_USAGE
    )
    return
  }
  const fromRelative = toPosix(
    path.relative(config.docRoot, path.resolve(config.docRoot, from))
  )
  // 移せるのは移動を促す警告の候補だけである。任意のファイルを正本に入れ替えさせない。
  if (!config.migrationCandidates.includes(fromRelative)) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "not_a_candidate",
      `${fromRelative} は移動の候補ではありません。候補: ${config.migrationCandidates.join("・") || "無し"}`,
      { written: false, candidates: config.migrationCandidates }
    )
    return
  }
  // 候補には 0.6 の独自の名前の正本も入るので、名前ではなく拡張子で絞る。
  // paths.architecture に書かれたソースなどを正本へ写して消さない。
  if (path.extname(fromRelative).toLowerCase() !== ".md") {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "not_markdown",
      `${fromRelative} は Markdown(拡張子 .md)ではないため移しません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`,
      { written: false }
    )
    return
  }
  // 正本の場所が外を指すリンク(切れたものを含む)なら、外へ写さずに理由を返す。
  let architectureIsLink = false
  try {
    architectureIsLink = fs.lstatSync(config.architecturePath).isSymbolicLink()
  } catch {
    // 無ければリンクでもない
  }
  if (
    architectureIsLink &&
    !pathInside(config.architecturePath, config.docRoot)
  ) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "outside_root",
      outsideDocumentMessage(config.architecturePath),
      { written: false }
    )
    return
  }
  if (fs.existsSync(config.architecturePath)) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "architecture_exists",
      `${config.architectureRelative} が既にあります。中身を突き合わせて 1 つにまとめてから、移動の元を消してください。`,
      { written: false }
    )
    return
  }
  const source = path.resolve(config.docRoot, fromRelative)
  // 写すのは確かめた実体パスにする。確かめた後にリンクを外へ差し替えられても、外を写さない。
  const real = realFileInside(source, config.docRoot)
  if (real === null) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "source_outside_root",
      `${fromRelative} の実体がリポジトリの中の通常のファイルではありません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`,
      { written: false }
    )
    return
  }
  // ハーネスが読む文書のリンク先を移すと、リンクが切れて指示書が読めなくなる。
  const linked = ["CLAUDE.md", "AGENTS.md"].find(
    (name) =>
      realFileInside(path.join(config.docRoot, name), config.docRoot) === real
  )
  if (linked !== undefined) {
    noteWarnings(config.warnings)
    emitWriteFailure(
      command,
      "source_linked",
      `${linked} が ${fromRelative} へのリンクのため、移すと ${linked} を読めなくなります。${linked} を通常のファイルに置き換えてからやり直してください。`,
      { written: false }
    )
    return
  }
  // 設定から外すのは移した後に行う。設定を先に書き換えて移動に失敗すると、文書の保護が外れる。
  let nextConfig: string | null = null
  try {
    if (fs.existsSync(config.configPath)) {
      // 外を指す symlink の設定は読まず、書き換えもしない(書き込みがリンクの先へ届く)。
      nextConfig = withoutFolder(
        readConfigText(config.configPath, config.docRoot),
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
    fs.copyFileSync(real, config.architecturePath, fs.constants.COPYFILE_EXCL)
  } catch (error) {
    // 写す途中で失敗したときは書きかけを消す。EEXIST は他が作った正本なので残す。
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      try {
        fs.rmSync(config.architecturePath, { force: true })
      } catch {
        // 消せなくても、元のエラーを返す。
      }
    }
    noteWarnings(config.warnings)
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
      writeFileAtomic(config.configPath, nextConfig)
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
  noteWarnings(after.warnings)
  // 設定を書き換えられなかった(壊れている・未知の version など)のに、移した元が
  // paths.architecture に残っているときは知らせる。
  const stillListed = after.folderArchitecturePaths.includes(source)
  emitResult(command, {
    ok: true,
    written: true,
    from: fromRelative,
    to: config.architectureRelative,
    configUpdated,
    stillListed,
    warnings: after.warnings
  })
}
