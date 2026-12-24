// metatron.config.json の読み取りと、文書パスの解決。
//
// 規則の正本はファイル契約
// `harness-docs/design/2026-08-16-file-contract-freeze.md` の §2(設定スキーマ)と
// §3(ルート解決とパス解決の規則)。このファイルはその契約の**正本の実装**である。
//
// 同じ規則の写しを codiel(`plugins/codiel/src/hooks/lib.ts` の findDocRoot /
// resolveDocPaths)が独立に持つ。ここを変えたら追随させ、契約 §14 の 2 者比較テストを通すこと。
//
// この層は第 2 層(機構自身の動作)であり、フェイルオープンする。
// どんな異常環境でも例外を投げず、既定値へ落として warnings に理由を積む。

import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathInside, readRealFile, realFileInside } from "./inside-root.js"

export const CONFIG_FILENAME = "metatron.config.json"
export const SUPPORTED_VERSION = 1

/** 既定の正本と、フォルダごとの文書のファイル名。 */
export const ARCHITECTURE_PATH = "ARCHITECTURE.md"
/** document で選べる文書。どれも docRoot 直下のファイルを指す。 */
export const DOCUMENT_NAMES = [
  ARCHITECTURE_PATH,
  "CLAUDE.md",
  "AGENTS.md"
] as const
export type DocumentName = (typeof DOCUMENT_NAMES)[number]
/** 0.6.3 までの既定の配置。paths.architecture に挙げていなければ、ルートへの移動を促す。 */
export const LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md"

export interface ResolvedConfig {
  /** 契約 §3 規則 1 で解決したルート(絶対パス)。 */
  docRoot: string
  /** 設定ファイルが置かれる(または置かれるはずの)絶対パス。 */
  configPath: string
  /** 設定ファイルが存在したか。存在しないことは異常ではなく、警告も積まない。 */
  configExists: boolean
  /** 管理する文書(正本)の名前。 */
  document: DocumentName
  /** 正本(docRoot 直下の document)の絶対パス。 */
  architecturePath: string
  /** 正本の docRoot からの相対パス。document と同じ値になる。 */
  architectureRelative: string
  /**
   * paths.architecture に挙げた、フォルダごとの ARCHITECTURE.md の絶対パス。
   * 無効な要素と正本と同じパスは含めない。document が ARCHITECTURE.md でなければ空になる。
   */
  folderArchitecturePaths: string[]
  /** /metatron:update で正本へ移すよう警告した文書の docRoot からの相対パス。 */
  migrationCandidates: string[]
  /** SubagentStart で本文を注入しないサブエージェントの agent_type。 */
  excludeAgentTypes: string[]
  /** 設定を読めなかった理由・無効な要素を捨てた理由・移動の案内。空配列が正常。 */
  warnings: string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// 実体パスへ解決する。解決できない場合(存在しない・権限が無い)は与えられた値をそのまま返す。
function realpathOrSelf(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return dir
  }
}

// 契約 §3 規則 1 の段 1 の判定。存在チェックだけで行う(種別を見ない)。
// 3 実装がこの 1 行を同じ形で持つことが一致の条件なので、条件を増やさない。
function hasConfigFile(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, CONFIG_FILENAME))
  } catch {
    return false
  }
}

// git を実行できないときの境界。worktree の `.git` はファイルなので、種別を問わない。
function existsGit(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, ".git"))
  } catch {
    return false
  }
}

/**
 * git を起動する環境変数。PATH は、自分で絶対パスの要素だけに絞る。空の PATH を Node は「git なし」と扱うが、
 * Bun は既定の PATH で git を起動する。空の要素と相対の要素は cwd の git を起動し得るので外す。
 * 絞った後に PATH が残らないときは `null` を返し、呼び出し元は「git なし」として扱う。
 */
export function gitSpawnEnv(
  base: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv | null {
  const key =
    Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH"
  const gitPath = (base[key] ?? "")
    .split(path.delimiter)
    .filter((e) => path.isAbsolute(e))
    .join(path.delimiter)
  return gitPath === "" ? null : { ...base, [key]: gitPath }
}

// 契約 §3 規則 1 の段 2。必ず `git rev-parse --show-toplevel` を実行して得る。
// `.git` の手作業探索で代替しない(worktree の .git ファイル形式や
// GIT_CEILING_DIRECTORIES の挙動を再現できず、実装間で結果が割れるため)。
// git 未インストール(ENOENT で status が null)・git 管理外(exit 128)・
// タイムアウト・その他の非 0 終了は、原因を区別せず「無かった」として扱う。
function gitToplevel(cwd: string): string | null {
  const env = gitSpawnEnv()
  if (env === null) return null
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    })
    if (res.status !== 0) return null
    const out = res.stdout?.trim()
    if (!out) return null
    return path.resolve(out)
  } catch {
    return null
  }
}

/**
 * 契約 §3 規則 1: ルート解決。
 *
 * 1. `metatron.config.json` を持つ最も近い祖先ディレクトリ(開始ディレクトリ自身を含み、git の
 *    toplevel より上は見ない)
 * 2. 無ければ `git rev-parse --show-toplevel`
 * 3. それも無ければ開始ディレクトリ
 *
 * 探索の前に開始ディレクトリを `fs.realpathSync` で実体パスへ解決する。段 2 が実体パスを
 * 返すため、段 1 を文字列操作だけで辿るとシンボリックリンク越しの起動で両者が別の
 * ディレクトリ木を辿り、実装間で docRoot が食い違う。
 *
 * 段 1 の探索は git の toplevel(段 2 の値)で打ち切る。親リポジトリの中に置いた
 * worktree が、親の設定ファイルを拾って親の文書を docRoot にしないためである。
 * リポジトリの外に置いた設定ファイルは拾わない。
 * git を実行できないときは、`.git`(ディレクトリかファイル)を持つディレクトリを境界にする。
 * 開始ディレクトリに設定ファイルがあれば、git を実行せずにそこを返す。
 */
export function findDocRoot(startDir?: string): string {
  const start = realpathOrSelf(path.resolve(startDir ?? process.cwd()))

  // 段 1 の最初の候補で決まるときは git を実行しない。
  if (hasConfigFile(start)) return start

  const top = gitToplevel(start)

  // 段 1: 開始ディレクトリから祖先を辿る。git の toplevel 自身も候補に含め、その先へは
  // 進まない。git を実行できないときは `.git` を持つディレクトリで打ち切る。
  let dir = start
  while (true) {
    if (hasConfigFile(dir)) return dir
    if (top ? dir === top : existsGit(dir)) break
    const parent = path.dirname(dir)
    // ファイルシステムのルートに達したら打ち切る。
    if (parent === dir) break
    dir = parent
  }

  // 段 2
  if (top) return top

  // 段 3
  return start
}

// Windows で書かれた設定を POSIX 上でも同じに解釈するため、区切りを "/" に寄せてから判定する。
function normalizeSeparators(value: string): string {
  return value.replace(/\\/g, "/")
}

// プラットフォームに依らず絶対パスとみなす形:
// POSIX の先頭 "/"、Windows のドライブレター、UNC。
function looksAbsolute(value: string): boolean {
  return (
    path.isAbsolute(value) ||
    /^[A-Za-z]:\//.test(value) ||
    value.startsWith("//")
  )
}

function toPosix(value: string): string {
  return value.split(path.sep).join("/")
}

// 契約 §3 規則 2・規則 3。1 要素の検査。
// 絶対パスとルート外への脱出は拒否し、理由を積んで null を返す(その要素だけ捨てる)。
function resolveConfiguredPath(
  docRoot: string,
  raw: unknown,
  label: string,
  warnings: string[]
): string | null {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} が空でない文字列でないため、この要素を無視します。`)
    return null
  }

  const value = normalizeSeparators(raw)
  if (looksAbsolute(value)) {
    warnings.push(
      `${label} が絶対パス(${raw})のため、この要素を無視します。` +
        `マシン固有の絶対パスはリポジトリの可搬性を失わせるため受け付けません。`
    )
    return null
  }

  const absolute = path.resolve(docRoot, value)
  const relative = path.relative(docRoot, absolute)
  const escapes =
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  if (escapes) {
    warnings.push(
      `${label} がルート外(${raw})を指すため、この要素を無視します。`
    )
    return null
  }

  return absolute
}

export function isDocumentName(value: unknown): value is DocumentName {
  return (DOCUMENT_NAMES as readonly unknown[]).includes(value)
}

// 管理する文書の名前。codiel の resolveDocPaths が同じ規則を独立に持つ。
function resolveDocument(raw: unknown, warnings: string[]): DocumentName {
  if (raw === undefined) return ARCHITECTURE_PATH
  if (isDocumentName(raw)) return raw
  warnings.push(
    `document の値(${JSON.stringify(raw)})は ${DOCUMENT_NAMES.join("・")} のどれでもないため、${ARCHITECTURE_PATH} を使います。`
  )
  return ARCHITECTURE_PATH
}

// paths.architecture(文字列か配列)をフォルダごとの文書の絶対パスの一覧にする。
// 無効な要素は捨てて理由を積む。正本と同じパスと重複は除く。
function resolveFolderArchitectures(
  docRoot: string,
  raw: unknown,
  warnings: string[]
): string[] {
  if (raw === undefined) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const root = path.resolve(docRoot, ARCHITECTURE_PATH)
  const result: string[] = []
  items.forEach((item, index) => {
    const label = Array.isArray(raw)
      ? `paths.architecture[${index}]`
      : "paths.architecture"
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings)
    if (absolute === null) return
    // フォルダごとの文書は ARCHITECTURE.md に限る。他のファイルを挙げると、その本文を注入してしまう。
    if (path.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(
        `${label} のファイル名が ${ARCHITECTURE_PATH} でない(${String(item)})ため、この要素を無視します。`
      )
      return
    }
    if (absolute === root || result.includes(absolute)) return
    result.push(absolute)
  })
  return result
}

// paths.architecture のうち、ファイル名が ARCHITECTURE.md でないために外した要素の絶対パス。
// 0.6 までは独自の名前のファイルを正本にできたので、ルートに正本が無いときは移す候補にする。
// ハーネスが読む CLAUDE.md・AGENTS.md・CLAUDE.local.md は、移すと指示書が消えるので候補にしない。
// 警告は resolveFolderArchitectures が積むので、ここでは積まない。
function renamedFolders(docRoot: string, raw: unknown): string[] {
  if (raw === undefined) return []
  const items = Array.isArray(raw) ? raw : [raw]
  const result: string[] = []
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", [])
    if (absolute === null) continue
    const name = path.basename(absolute)
    if (name === ARCHITECTURE_PATH) continue
    if (
      ["claude.md", "agents.md", "claude.local.md"].includes(name.toLowerCase())
    )
      continue
    if (!result.includes(absolute)) result.push(absolute)
  }
  return result
}

function isFileSafe(target: string): boolean {
  try {
    return fs.statSync(target).isFile()
  } catch {
    return false
  }
}

function sameFile(a: string, b: string): boolean {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b)
  } catch {
    return false
  }
}

// ルートへの移動を促す警告。次のどちらかに当たる文書を挙げて 1 件だけ積む。
// - docs/ARCHITECTURE.md があり、paths.architecture に挙げていない。
//   ただし、正本か挙げた文書と同じ実体(移した後に残したリンクなど)のときは除く。
// - ルートに ARCHITECTURE.md が無く、paths.architecture に挙げた文書がある。ファイル名が
//   ARCHITECTURE.md でないために外した要素(0.6 までの独自の名前の正本)も含める。
// 警告した文書の相対パスを返す。SessionStart が init でなく移動を案内するのに使う。
// codiel の resolveDocPaths が同じ規則を独立に持つ。警告の有無と件数を揃える。
function migrationWarning(
  docRoot: string,
  folders: string[],
  warnings: string[],
  renamed: string[] = []
): string[] {
  const root = path.resolve(docRoot, ARCHITECTURE_PATH)
  const legacy = path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH)
  const rootExists = isFileSafe(root)
  const parts: string[] = []
  const candidates: string[] = []
  // 正本か挙げた文書と同じ実体(移した後に残したリンクなど)は候補にしない。
  if (
    isFileSafe(legacy) &&
    !folders.includes(legacy) &&
    ![root, ...folders].some((p) => isFileSafe(p) && sameFile(legacy, p))
  ) {
    candidates.push(legacy)
    parts.push(
      `${LEGACY_ARCHITECTURE_PATH} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。docs/ のフォルダの文書として残すなら metatron.config.json の paths.architecture に挙げます。`
    )
  }
  if (!rootExists) {
    const listed = [...folders, ...renamed].filter((p) => isFileSafe(p))
    if (listed.length > 0) {
      candidates.push(...listed)
      const names = listed
        .map((p) => toPosix(path.relative(docRoot, p)))
        .join("・")
      parts.push(
        `正本の ${ARCHITECTURE_PATH} がありません。${names} のうち正本にするものを /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`
      )
    }
  }
  if (parts.length > 0) warnings.push(parts.join(""))
  return candidates.map((p) => toPosix(path.relative(docRoot, p)))
}

// injection.excludeAgentTypes を読む。空でない文字列の配列でなければ理由を積んで無視する。
// 旧版の injection.enabled・injection.maxChars は警告を出さずに無視する。
// codiel の resolveDocPaths が同じ検査を持ち、警告の有無と件数を揃える。
function resolveExcludeAgentTypes(
  source: Record<string, unknown> | undefined,
  warnings: string[]
): string[] {
  const injection = source?.injection
  if (!isPlainObject(injection)) return []
  const raw = injection.excludeAgentTypes
  if (raw === undefined) return []
  if (
    !Array.isArray(raw) ||
    raw.some((v) => typeof v !== "string" || v.trim() === "")
  ) {
    warnings.push(
      "injection.excludeAgentTypes が空でない文字列の配列でないため、無視します。"
    )
    return []
  }
  // 照合は agent_type との完全一致なので、前後の空白は格納時に除く。
  return [...new Set((raw as string[]).map((v) => v.trim()))]
}

function buildConfig(
  docRoot: string,
  configPath: string,
  configExists: boolean,
  folders: string[],
  warnings: string[],
  excludeAgentTypes: string[] = [],
  renamed: string[] = [],
  document: DocumentName = ARCHITECTURE_PATH
): ResolvedConfig {
  const migrationCandidates =
    document === ARCHITECTURE_PATH
      ? migrationWarning(docRoot, folders, warnings, renamed)
      : []
  return {
    docRoot,
    configPath,
    configExists,
    document,
    architecturePath: path.resolve(docRoot, document),
    architectureRelative: document,
    folderArchitecturePaths: folders,
    migrationCandidates,
    excludeAgentTypes,
    warnings
  }
}

function defaultsFor(docRoot: string, warnings: string[]): ResolvedConfig {
  return buildConfig(
    docRoot,
    path.join(docRoot, CONFIG_FILENAME),
    false,
    [],
    warnings
  )
}

function isSymlink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

/** 実体が docRoot の外か、通常のファイルでない設定ファイル。 */
export class OutsideConfigError extends Error {}

/** 設定ファイルの実体が docRoot の中の通常のファイルなら、その本文。外を指す symlink の先は読まない。 */
export function readConfigText(configPath: string, docRoot: string): string {
  const real = realFileInside(configPath, docRoot)
  const buf = real === null ? null : readRealFile(real)
  if (buf === null) throw new OutsideConfigError(configPath)
  return buf.toString("utf8")
}

function loadConfigInner(startDir?: string): ResolvedConfig {
  const warnings: string[] = []
  const docRoot = findDocRoot(startDir)
  const configPath = path.join(docRoot, CONFIG_FILENAME)

  let configExists = false
  let parsed: unknown
  let parseOk = false
  try {
    // 外を指す symlink は、先の有無によらず「あるが読まない」として扱う(外のファイルの有無を出さない)。
    const outside = isSymlink(configPath) && !pathInside(configPath, docRoot)
    if (outside || fs.existsSync(configPath)) {
      configExists = true
      if (outside) throw new OutsideConfigError(configPath)
      // 外を指す symlink の先は読まない。値が警告や注入文に出る。
      parsed = JSON.parse(readConfigText(configPath, docRoot))
      parseOk = true
    }
  } catch (error) {
    // 「設定ファイルが無い」は警告にしないが、「あるのに読めなかった」は 1 行添える。
    warnings.push(
      error instanceof OutsideConfigError
        ? "設定ファイルの実体が、そのフォルダの外にあるか通常のファイルでないため、読まずに既定値を使用します。"
        : "設定を読めなかったため既定値を使用します。"
    )
  }

  // 契約 §2: 構文エラーだけでなく、トップレベルがオブジェクトでない場合
  // (配列・null・数値・文字列)も「壊れた JSON」に含める。
  let source: Record<string, unknown> | undefined
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed
    } else {
      warnings.push(
        "設定のトップレベルがオブジェクトでないため既定値を使用します。"
      )
    }
  }

  // 契約 §2: version が未知の値なら全項目を既定値扱いにし、警告を 1 行添える。
  if (source !== undefined) {
    const version = source.version
    if (version !== undefined && version !== SUPPORTED_VERSION) {
      warnings.push(
        `設定の version(${JSON.stringify(version)})が未知のため、全項目に既定値を使用します。`
      )
      source = undefined
    }
  }

  const pathsRaw = source?.paths
  const paths = isPlainObject(pathsRaw) ? pathsRaw : undefined
  if (pathsRaw !== undefined && paths === undefined) {
    warnings.push(
      "paths がオブジェクトでないため、文書パスに既定値を使用します。"
    )
  }

  const document = resolveDocument(source?.document, warnings)
  let foldersRaw = paths?.architecture
  if (document !== ARCHITECTURE_PATH) {
    const empty =
      foldersRaw === undefined ||
      foldersRaw === "" ||
      (Array.isArray(foldersRaw) && foldersRaw.length === 0)
    if (!empty)
      warnings.push(
        `document が ${document} のため、paths.architecture を無視します。`
      )
    foldersRaw = undefined
  }
  const folders = resolveFolderArchitectures(docRoot, foldersRaw, warnings)
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings)
  // 未知キー($schema と、廃止した paths.gotchas を含む)は無視する。エラーにしない(契約 §2)。
  return buildConfig(
    docRoot,
    configPath,
    configExists,
    folders,
    warnings,
    excludeAgentTypes,
    renamedFolders(docRoot, foldersRaw),
    document
  )
}

/**
 * 設定の読み取りとパス解決。契約 §2・§3 の実装。
 *
 * 解決結果はキャッシュしない(契約 §3 規則 4)。
 * 例外を投げない。どんな異常環境でも既定値へ落として warnings に理由を積む。
 */
export function loadConfig(startDir?: string): ResolvedConfig {
  try {
    return loadConfigInner(startDir)
  } catch {
    let docRoot: string
    try {
      docRoot = path.resolve(startDir ?? process.cwd())
    } catch {
      docRoot = startDir ?? "."
    }
    return defaultsFor(docRoot, [
      "設定の解決に失敗したため既定値を使用します。"
    ])
  }
}
