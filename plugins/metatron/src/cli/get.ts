// 読み取り系サブコマンド(契約 §12)。
//
// この経路は第 2 層(フェイルオープン)である。どんな異常環境でも例外を外へ出さず、
// **常に exit 0** で「読めなかった」という事実を JSON で返す。

import fs from "node:fs"
import path from "node:path"
import {
  ARCHITECTURE_LINE_LIMIT,
  countArchitectureLines,
  extractDomains,
  findSection,
  lineLimitWarning,
  parseArchitectureForRead
} from "../lib/architecture.js"
import {
  ARCHITECTURE_PATH,
  loadConfig,
  type ResolvedConfig
} from "../lib/config.js"
import { pathInside, realFileInside } from "../lib/inside-root.js"
import { stringFlag } from "./args.js"
import { outsideDocumentMessage, readDocument } from "./input.js"
import {
  emitReadFailure,
  emitResult,
  messageOf,
  noteWarnings
} from "./output.js"
import { CLI_COMMAND, commandLine, metatronCliPath } from "./paths.js"
import { type ArchitectureTarget, resolveTarget } from "./target.js"

export interface GetContext {
  flags: Record<string, string | true>
  cwd: string
}

function configOf(cwd: string): ResolvedConfig {
  return loadConfig(cwd)
}

// 読み取りの経路なので、対象を受け付けないときも exit 0 で理由を返す。
function targetOf(
  command: string,
  config: ResolvedConfig,
  ctx: GetContext
): ArchitectureTarget | null {
  const result = resolveTarget(config, ctx.flags)
  if (result.ok) return result.target
  emitReadFailure(command, "unknown_architecture", result.message, {
    warnings: config.warnings
  })
  return null
}

// ---------------------------------------------------------------------------
// get config
// ---------------------------------------------------------------------------

export function runGetConfig(ctx: GetContext): void {
  const command = "get config"
  const config = configOf(ctx.cwd)
  const architecture = readDocument(config.architecturePath, config.docRoot)
  // outside は実体が docRoot の中の通常のファイルでないこと。exists は中の文書が存在するか
  // (読めるかは問わない)。外を指すときは常に false にし、外のファイルの有無を出さない。
  const presence = (p: string): { exists: boolean; outside: boolean } => {
    const outside =
      !pathInside(p, config.docRoot) ||
      (fs.existsSync(p) && realFileInside(p, config.docRoot) === null)
    return { exists: !outside && fs.existsSync(p), outside }
  }
  const folderArchitectures = config.folderArchitecturePaths.map((p) => ({
    path: p,
    relative: path.relative(config.docRoot, p).split(path.sep).join("/"),
    ...presence(p)
  }))
  const warnings = [
    ...config.warnings,
    ...architecture.warnings,
    ...[
      ...(architecture.outside ? [config.architecturePath] : []),
      ...folderArchitectures.filter((d) => d.outside).map((d) => d.path)
    ].map(outsideDocumentMessage)
  ]
  noteWarnings(warnings)
  emitResult(command, {
    ok: true,
    docRoot: config.docRoot,
    configPath: config.configPath,
    configExists: config.configExists,
    // 管理する文書の名前。architecture がそのパスを持つ。
    document: config.document,
    architecture: {
      path: config.architecturePath,
      relative: config.architectureRelative,
      exists: presence(config.architecturePath).exists,
      outside: architecture.outside
    },
    // 移動を促す警告の候補。move-architecture --from に渡す。
    migrationCandidates: config.migrationCandidates,
    // paths.architecture に挙げたフォルダごとの文書。移した後に残った要素を見つけるのにも使う。
    folderArchitectures: folderArchitectures.map(
      ({ relative, exists, outside }) => ({
        relative,
        exists,
        outside
      })
    ),
    cli: {
      path: metatronCliPath(),
      command: CLI_COMMAND,
      initConfig: commandLine("init-config"),
      moveArchitecture: commandLine("move-architecture --from <path>")
    },
    warnings
  })
}

// ---------------------------------------------------------------------------
// get architecture
// ---------------------------------------------------------------------------

export function runGetArchitecture(ctx: GetContext): void {
  const command = "get architecture"
  const config = configOf(ctx.cwd)
  const target = targetOf(command, config, ctx)
  if (target === null) return
  const file = readDocument(target.path, config.docRoot)
  const doc = parseArchitectureForRead(file.text)
  // 外を指して読まなかった本文の解析の警告は混ぜない。
  const warnings = [
    ...config.warnings,
    ...file.warnings,
    ...(file.outside ? [] : doc.warnings)
  ]
  noteWarnings(warnings)

  const section = stringFlag(ctx.flags, "section")

  if (file.outside) {
    emitReadFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      {
        path: target.path,
        exists: false,
        section: section ?? null,
        warnings
      }
    )
    return
  }

  if (!file.exists) {
    // move-architecture が移せるのは .md だけなので、ほかの候補は案内しない。
    const movable = config.migrationCandidates.filter(
      (p) => path.extname(p).toLowerCase() === ".md"
    )
    const next =
      target.path !== config.architecturePath
        ? ""
        : movable.length > 0
          ? `${movable.join("、")} を /metatron:update で移します。`
          : config.document !== ARCHITECTURE_PATH &&
              realFileInside(
                path.join(config.docRoot, ARCHITECTURE_PATH),
                config.docRoot
              ) !== null
            ? `残っている ${ARCHITECTURE_PATH} を /metatron:update で移します。`
            : "/metatron:init で作成します。"
    emitReadFailure(
      command,
      "not_created",
      file.warnings.length > 0
        ? `${target.path} を読めません。権限などを確かめてください。`
        : `${target.path} は未作成です。${next}`,
      {
        path: target.path,
        exists: false,
        section: section ?? null,
        warnings
      }
    )
    return
  }

  if (section !== undefined) {
    const found = findSection(doc, section.trim())
    if (found === undefined) {
      emitReadFailure(
        command,
        "section_not_found",
        `セクション「${section}」は ${target.path} にありません。`,
        {
          path: target.path,
          exists: true,
          section,
          headings: doc.sections.map((s) => s.heading),
          warnings
        }
      )
      return
    }
    emitResult(command, {
      ok: true,
      path: target.path,
      exists: true,
      section: {
        heading: found.heading,
        body: found.body,
        raw: found.raw
      },
      warnings
    })
    return
  }

  const lineCount = countArchitectureLines(file.text)
  // 目安は注入の量を抑えるためにあるので、注入しない文書には当てない。
  const lineWarning =
    config.document === ARCHITECTURE_PATH ? lineLimitWarning(lineCount) : null
  if (lineWarning !== null) {
    warnings.push(lineWarning)
    noteWarnings([lineWarning])
  }
  emitResult(command, {
    ok: true,
    path: target.path,
    exists: true,
    lineCount,
    lineLimit: ARCHITECTURE_LINE_LIMIT,
    eol: doc.eol === "\r\n" ? "crlf" : "lf",
    preamble: doc.preamble,
    headings: doc.sections.map((s) => s.heading),
    sections: doc.sections.map((s) => ({ heading: s.heading, body: s.body })),
    text: file.text,
    warnings
  })
}

// ---------------------------------------------------------------------------
// get domains
// ---------------------------------------------------------------------------

export function runGetDomains(ctx: GetContext): void {
  const command = "get domains"
  const config = configOf(ctx.cwd)
  const target = targetOf(command, config, ctx)
  if (target === null) return
  const file = readDocument(target.path, config.docRoot)
  const result = extractDomains(file.text)
  // 外を指して読まなかった本文の解析の警告は混ぜない。
  const warnings = [
    ...config.warnings,
    ...file.warnings,
    ...(file.outside ? [] : result.warnings)
  ]
  noteWarnings(warnings)

  if (file.outside) {
    emitReadFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      {
        path: target.path,
        exists: false,
        reason: "outside_root",
        domains: null,
        warnings
      }
    )
    return
  }

  if (!result.ok) {
    emitReadFailure(
      command,
      result.reason ?? "block_not_found",
      result.message ?? "ドメインマップを読めませんでした。",
      {
        path: target.path,
        exists: file.exists,
        reason: result.reason,
        domains: null,
        warnings
      }
    )
    return
  }

  emitResult(command, {
    ok: true,
    path: target.path,
    exists: file.exists,
    reason: null,
    domains: result.domains,
    warnings
  })
}

// ---------------------------------------------------------------------------
// ディスパッチ
// ---------------------------------------------------------------------------

const GET_TARGETS = ["config", "architecture", "domains"]

export function runGet(target: string | undefined, ctx: GetContext): void {
  const command = target === undefined ? "get" : `get ${target}`
  try {
    switch (target) {
      case "config":
        runGetConfig(ctx)
        return
      case "architecture":
        runGetArchitecture(ctx)
        return
      case "domains":
        runGetDomains(ctx)
        return
      default:
        emitReadFailure(
          command,
          "unknown_target",
          `get の対象は ${GET_TARGETS.join(" / ")} のいずれかです(受領: ${JSON.stringify(target ?? null)})。`,
          { targets: GET_TARGETS }
        )
        return
    }
  } catch (error) {
    // 第 2 層はフェイルオープン。読めなかったことを事実として返し、exit 0 のままにする。
    emitReadFailure(command, "internal_error", messageOf(error))
  }
}
