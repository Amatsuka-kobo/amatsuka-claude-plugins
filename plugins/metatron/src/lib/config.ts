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

export const CONFIG_FILENAME = "metatron.config.json"
export const SUPPORTED_VERSION = 1

export const DEFAULT_ARCHITECTURE_PATH = "ARCHITECTURE.md"
/** 0.6.3 までの既定の配置。paths.architecture が未設定でここにあれば、移すまで使う。 */
export const LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md"

export interface ResolvedConfig {
  /** 契約 §3 規則 1 で解決したルート(絶対パス)。 */
  docRoot: string
  /** 設定ファイルが置かれる(または置かれるはずの)絶対パス。 */
  configPath: string
  /** 設定ファイルが存在したか。存在しないことは異常ではなく、警告も積まない。 */
  configExists: boolean
  /** ARCHITECTURE の絶対パス。 */
  architecturePath: string
  /** ARCHITECTURE の docRoot からの相対パス(区切りは常に "/")。 */
  architectureRelative: string
  /**
   * 直接編集を拒否する絶対パス。paths.architecture が未設定のときは、既定と旧既定の両方を含む。
   * どちらかのファイルを作るだけで正本が切り替わるので、正本でない方も守る。
   */
  protectedPaths: string[]
  /** 既定値へ落とした理由・設定を読めなかった理由。空配列が正常。 */
  warnings: string[]
}

// paths.architecture が未設定のときに守る、既定と旧既定の 2 つの絶対パス。
function unsetCandidates(docRoot: string): string[] {
  return [
    path.resolve(docRoot, DEFAULT_ARCHITECTURE_PATH),
    path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH)
  ]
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

// 契約 §3 規則 1 の段 2。必ず `git rev-parse --show-toplevel` を実行して得る。
// `.git` の手作業探索で代替しない(worktree の .git ファイル形式や
// GIT_CEILING_DIRECTORIES の挙動を再現できず、実装間で結果が割れるため)。
// git 未インストール(ENOENT で status が null)・git 管理外(exit 128)・
// タイムアウト・その他の非 0 終了は、原因を区別せず「無かった」として扱う。
function gitToplevel(cwd: string): string | null {
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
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

interface ResolvedPath {
  relative: string
  absolute: string
}

// paths.architecture が未設定で旧既定の配置に文書があれば、ルートの有無によらず旧既定を使い、
// 移動を促す警告を積む。ルートのファイルの有無で正本を切り替えると、無関係なルートの
// ARCHITECTURE.md や直接の Write 1 回で正本と保護対象が入れ替わる。
// 拒否された設定値は旧既定へ落とさない(警告が名指す既定値と食い違うため)。
// codiel の resolveDocPaths が同じ規則を独立に持つ。
function legacyFallback(
  docRoot: string,
  warnings: string[]
): ResolvedPath | null {
  const legacy = path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH)
  try {
    if (!fs.statSync(legacy).isFile()) return null
  } catch {
    return null
  }
  warnings.push(
    `ARCHITECTURE が旧既定の ${LEGACY_ARCHITECTURE_PATH} にあります。既定の配置は ${DEFAULT_ARCHITECTURE_PATH} です。/metatron:update で移すまで ${LEGACY_ARCHITECTURE_PATH} を使用します。`
  )
  return { relative: LEGACY_ARCHITECTURE_PATH, absolute: legacy }
}

// 契約 §3 規則 2・規則 3。
// 絶対パスとルート外への脱出は拒否し、その項目だけ既定値に落として理由を積む。
function resolveConfiguredPath(
  docRoot: string,
  raw: unknown,
  fallback: string,
  label: string,
  warnings: string[]
): ResolvedPath {
  const useFallback = (): ResolvedPath => ({
    relative: fallback,
    absolute: path.resolve(docRoot, fallback)
  })

  if (raw === undefined) {
    if (label === "architecture") {
      return legacyFallback(docRoot, warnings) ?? useFallback()
    }
    return useFallback()
  }

  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(
      `paths.${label} が空でない文字列でないため、既定値 ${fallback} を使用します。`
    )
    return useFallback()
  }

  const value = normalizeSeparators(raw)
  if (looksAbsolute(value)) {
    warnings.push(
      `paths.${label} が絶対パス(${raw})のため、既定値 ${fallback} を使用します。` +
        `マシン固有の絶対パスはリポジトリの可搬性を失わせるため受け付けません。`
    )
    return useFallback()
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
      `paths.${label} がルート外(${raw})を指すため、既定値 ${fallback} を使用します。`
    )
    return useFallback()
  }

  return { relative: toPosix(relative), absolute }
}

function defaultsFor(docRoot: string, warnings: string[]): ResolvedConfig {
  const architecture = legacyFallback(docRoot, warnings) ?? {
    relative: DEFAULT_ARCHITECTURE_PATH,
    absolute: path.resolve(docRoot, DEFAULT_ARCHITECTURE_PATH)
  }
  return {
    docRoot,
    configPath: path.join(docRoot, CONFIG_FILENAME),
    configExists: false,
    architecturePath: architecture.absolute,
    architectureRelative: architecture.relative,
    protectedPaths: unsetCandidates(docRoot),
    warnings
  }
}

function loadConfigInner(startDir?: string): ResolvedConfig {
  const warnings: string[] = []
  const docRoot = findDocRoot(startDir)
  const configPath = path.join(docRoot, CONFIG_FILENAME)

  let configExists = false
  let parsed: unknown
  let parseOk = false
  try {
    if (fs.existsSync(configPath)) {
      configExists = true
      parsed = JSON.parse(fs.readFileSync(configPath, "utf8"))
      parseOk = true
    }
  } catch {
    // 「設定ファイルが無い」は警告にしないが、「あるのに読めなかった」は 1 行添える。
    warnings.push("設定を読めなかったため既定値を使用します。")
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

  const architecture = resolveConfiguredPath(
    docRoot,
    paths?.architecture,
    DEFAULT_ARCHITECTURE_PATH,
    "architecture",
    warnings
  )
  // 未知キー($schema と、廃止した paths.gotchas を含む)は無視する。エラーにしない(契約 §2)。
  return {
    docRoot,
    configPath,
    configExists,
    architecturePath: architecture.absolute,
    architectureRelative: architecture.relative,
    protectedPaths:
      paths?.architecture === undefined
        ? unsetCandidates(docRoot)
        : [architecture.absolute],
    warnings
  }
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
