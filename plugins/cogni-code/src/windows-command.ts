import { closeSync, openSync, readSync, statSync } from "node:fs"
import { win32 } from "node:path"

/**
 * Windows は、名前だけのコマンドを、PATH より先に、カレントディレクトリから探す。
 * 言語サーバーは、ワークスペースのルートをカレントディレクトリにして起動する。
 * 信頼しないリポジトリが、ルートに同じ名前の実行ファイルを置くと、それが起動される。
 * OS に探させず、探す場所から自分で探して、絶対パスで起動する
 */

/** 区切りもコロンも含まない、名前だけのコマンドか */
export function isBareName(command: string): boolean {
  return !/[\\/:]/.test(command)
}

/** ドライブか共有で始まり、カレントディレクトリとカレントドライブに左右されないパスか */
export const isFixed = (dir: string): boolean =>
  /^[A-Za-z]:[\\/]/.test(dir) || /^[\\/]{2}[^\\/]/.test(dir)

/**
 * Linux の /proc の cwd を通る絶対パスか。/proc/self/cwd は、そのプロセスのカレントディレクトリを指す。
 * 言語サーバーのカレントディレクトリは、ワークスペースのルートなので、絶対パスの形でも、ワークスペースの中を指す。
 * /proc/<pid>/root は、ファイルシステムのルートへ飛ぶ。そこから先を、ルートからのパスとして見直す。
 * パスの全体を先に字面で畳まない。/proc/self/root/../proc/self/cwd は、ルートの .. がルートにとどまるので、/proc/self/cwd を指す。
 * Linux は、.. を、シンボリックリンクをたどった後の場所から解決する。/dev/fd・/proc/net・/proc/thread-self などは、
 * /proc/<pid>/ の下を指す、OS が用意するリンクなので、/dev/fd/../cwd も、カレントディレクトリを指す。
 * リンクは展開しない。代わりに、/proc と /dev の下の .. を、カレントディレクトリを指し得るものとして扱う。
 * 利用者がほかの場所に作った、/proc を指すリンクは、見分けない
 */
export function viaProcCwd(file: string): boolean {
  if (!file.startsWith("/")) return false
  let stack: string[] = []
  for (const part of file.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (stack[0] === "proc" || stack[0] === "dev") return true
      stack.pop()
      continue
    }
    stack.push(part)
    if (stack[0] !== "proc" || stack[1] === undefined) continue
    // /proc/<pid>/task/<tid>/ は、/proc/<pid>/ と同じ項目を持つ
    const at = stack[2] === "task" && stack[3] !== undefined ? 4 : 2
    if (stack.length !== at + 1) continue
    if (part === "cwd") return true
    if (part === "root") stack = []
  }
  return false
}

/**
 * コマンドが、ワークスペースの中のファイルを指し得るか。名前でも、場所の決まる絶対パスでもないものが当たる。
 * 言語サーバーは、ワークスペースルートをカレントディレクトリにして起動するので、ルートからの相対で解決される。
 * Windows の C:name と \name も、今のドライブや、ドライブごとの今のディレクトリで、指す先が変わる。
 * Linux の /proc の cwd を通る絶対パスも、当たる
 */
export function pointsIntoWorkspace(
  command: string,
  windows = process.platform === "win32"
): boolean {
  if (windows) return !isBareName(command) && !isFixed(command)
  return (
    command.includes("/") && (!command.startsWith("/") || viaProcCwd(command))
  )
}

export const isRegularFile = (file: string): boolean => {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/** そのまま起動できる実行ファイルの拡張子 */
const EXECUTABLES = [".com", ".exe"]
/** 言語サーバーのコマンドとして探す拡張子。同じディレクトリでは、Windows の既定の PATHEXT と同じ順に探す */
const LAUNCHABLES = [".com", ".exe", ".bat", ".cmd"]

/**
 * Windows の PATH の値を、探す場所の一覧にする。引用符で囲まれた要素は、引用符を外す。
 * ドライブと区切りで始まる要素と、区切り2つで始まる要素だけを残す。ほかは、カレントディレクトリやカレントドライブで、指す先が変わる
 */
export function windowsPathEntries(value: string): string[] {
  return value
    .split(win32.delimiter)
    .map((entry) => entry.replace(/^"(.*)"$/, "$1"))
    .filter(isFixed)
}

/**
 * 名前だけのコマンドを、探す場所の順に探し、見つけた実行ファイルの絶対パスを返す。無ければ undefined。
 * 絶対パスでない探す場所は、使わない。名前でない文字列は、探さない
 */
export function findOnPath(
  command: string,
  searchPath: string[],
  isFile: (file: string) => boolean = isRegularFile,
  extensions: string[] = EXECUTABLES
): string | undefined {
  if (!isBareName(command) || command === "") return undefined
  // 拡張子の無い名前は、実行できるファイルではない
  const names = [
    ...(win32.extname(command) === "" ? [] : [command]),
    ...extensions.map((ext) => command + ext)
  ]
  for (const dir of searchPath) {
    if (!isFixed(dir)) continue
    for (const name of names) {
      const file = win32.join(dir, name)
      if (isFile(file)) return file
    }
  }
  return undefined
}

/**
 * スクリプトの相対パス。.cmd のあるディレクトリから、名前をたどる形だけを通す。
 * 区切りで始まるパスと、ドライブを含むパスは、cmd.exe が文字をつないだ結果と、違う場所として解決される。
 * 変数の展開(% と !)、cmd.exe の記号、ASCII でない文字も、通さない。cmd.exe は、コンソールのコードページで読む
 */
const NAME = "[A-Za-z0-9._@~+ -]+"
const TARGET = String.raw`(${NAME}(?:\\${NAME})*)`
/**
 * pnpm の .cmd が NODE_PATH に設定する値。読まずに通す。
 * 値を抜け出す引用符と、変数の展開と、cmd.exe の記号は、通さない。制御文字と、行の区切りになる文字も、通さない。
 * cmd.exe は、Ctrl-Z を改行として読む。利用者の名前などの、ASCII でない文字は、通す
 */
const NODE_PATH = String.raw`[^"%!^&|<>\u0000-\u001f\u007f-\u009f\u2028\u2029\ufffd]*`

/**
 * 1行の上限。UTF-8 のバイトで数える。cmd.exe の1行は、8191文字までと知られている。
 * cmd.exe が1バイトのコードページで読むと、1バイトが1文字になる。
 * Windows のランナーで測った形(% の展開を含まない、括弧の外の @set の行。8000〜20000文字の8通り)では、行は、切られなかった(#179)。
 * 括弧の中の行と、展開した後の長さは、測っていない。パッケージマネージャーの .cmd の行は、数百バイトである
 */
const MAX_SHIM_LINE = 4000

const line = (source: string): RegExp => new RegExp(`^${source}$`)

/**
 * npm が作る .cmd の全体。GitHub Actions の Windows のランナーで、npm 11 が作ったものである(2026-12-06)。
 * 字下げと行末も、そのまま照らす。SET は、行末の空白を、値に含める
 */
const NPM_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  String.raw`EXIT \/b`,
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  "",
  String.raw`IF EXIST "%dp0%\\node\.exe" \(`,
  String.raw`  SET "_prog=%dp0%\\node\.exe"`,
  String.raw`\) ELSE \(`,
  '  SET "_prog=node"',
  String.raw`  SET PATHEXT=%PATHEXT:;\.JS;=;%`,
  String.raw`\)`,
  "",
  String.raw`endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & "%_prog%" {2}"%dp0%\\${TARGET}" %\*`
].map(line)

/** pnpm が作る .cmd の全体。同じランナーで、pnpm 12 が作ったものである */
const PNPM_SHIM = [
  "@SETLOCAL",
  String.raw`@IF NOT DEFINED NODE_PATH \(`,
  `  @SET "NODE_PATH=${NODE_PATH}"`,
  String.raw`\) ELSE \(`,
  `  @SET "NODE_PATH=${NODE_PATH};%NODE_PATH%"`,
  String.raw`\)`,
  String.raw`@IF EXIST "%~dp0\\node\.exe" \(`,
  String.raw`  "%~dp0\\node\.exe" {2}"%~dp0\\${TARGET}" %\*`,
  String.raw`\) ELSE \(`,
  String.raw`  @SET PATHEXT=%PATHEXT:;\.JS;=;%`,
  String.raw`  node {2}"%~dp0\\${TARGET}" %\*`,
  String.raw`\)`
].map(line)

/**
 * yarn 1 が作る .cmd の全体。同じランナーで、yarn 1.22.22 が作ったものである。
 * yarn 4 は、.cmd を作らない(node_modules の形で入れた場合)
 */
const YARN_SHIM = [
  String.raw`@IF EXIST "%~dp0\\node\.exe" \(`,
  String.raw`  "%~dp0\\node\.exe" {2}"%~dp0\\${TARGET}" %\*`,
  String.raw`\) ELSE \(`,
  "  @SETLOCAL",
  String.raw`  @SET PATHEXT=%PATHEXT:;\.JS;=;%`,
  String.raw`  node {2}"%~dp0\\${TARGET}" %\*`,
  String.raw`\)`
].map(line)

/**
 * npm・pnpm・yarn 1 が作る .cmd が、node で起動するスクリプトのパスを返す。.cmd のあるディレクトリからの相対である。
 * .cmd と .bat は、シェルを通さないと起動できない。シェルを通すと、引数の記号が、別のコマンドとして実行され得る。
 * .cmd を読み、指すスクリプトを、node で直接起動する。
 * .cmd の全体が、実測した形と、行ごとに一致するときだけ返す。1行でも違えば、返さない。空白と BOM も、除かずに照らす。
 * cmd.exe で実行した場合と、起動するものを食い違わせない。承認のダイアログに出ないものを、起動に混ぜない
 */
export function shimTarget(text: string): string | undefined {
  const lines = text.split(/\r?\n/)
  while (lines.at(-1) === "") lines.pop()
  if (lines.some((l) => Buffer.byteLength(l, "utf8") > MAX_SHIM_LINE))
    return undefined
  for (const shim of [NPM_SHIM, PNPM_SHIM, YARN_SHIM]) {
    if (shim.length !== lines.length) continue
    const matches = shim.map((pattern, index) => pattern.exec(lines[index]))
    if (matches.some((match) => match === null)) continue
    // pnpm と yarn の .cmd は、起動の行が2つある。指すスクリプトが食い違えば、返さない
    const targets = new Set(
      matches.flatMap((match) => (match?.[1] === undefined ? [] : [match[1]]))
    )
    if (targets.size === 1) return [...targets][0]
  }
  return undefined
}

/** 台本として読む上限。パッケージマネージャーの .cmd は、数百バイトである */
const MAX_SHIM_BYTES = 64 * 1024

const readSmallText = (file: string): string | undefined => {
  let fd: number | undefined
  try {
    fd = openSync(file, "r")
    const buffer = Buffer.alloc(MAX_SHIM_BYTES + 1)
    const length = readSync(fd, buffer, 0, buffer.length, 0)
    // 上限を超えるファイルは、台本として読まない
    return length > MAX_SHIM_BYTES
      ? ""
      : buffer.subarray(0, length).toString("utf8")
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export type WindowsLaunch =
  | { file: string; args: string[] }
  | { failure: "not-found" | "unsupported-script"; detail: string }

/**
 * Windows で、コマンドを起動する実行ファイルと、先頭に足す引数を決める。
 * 名前だけのコマンドは、探す場所から探す。.cmd と .bat は、台本を読んで、指すスクリプトを node で起動する。
 * node は、.cmd の隣の node.exe があればそれを、無ければ、探す場所の node.com か node.exe を使う。
 * cmd.exe は、.cmd の中の node を、カレントディレクトリからも、PATHEXT のほかの拡張子(.bat・.cmd など)でも探す。そこは、合わせない。
 * yarn 1 と pnpm の .cmd は、node を起動する前に、PATHEXT から .JS を外す。それも、合わせない
 */
export function planWindowsLaunch(
  command: string,
  searchPath: string[],
  root: string,
  io: {
    isFile: (file: string) => boolean
    readText: (file: string) => string | undefined
  } = { isFile: isRegularFile, readText: readSmallText }
): WindowsLaunch {
  let file = command
  if (isBareName(command)) {
    const found = findOnPath(command, searchPath, io.isFile, LAUNCHABLES)
    if (found === undefined) return { failure: "not-found", detail: command }
    file = found
  }
  // Windows は、起動のときに、パスの最後の名前の末尾のドットと空白を削る(ランナーで実測した)。. と .. を畳んだ後の名前で見る
  const script = win32.resolve(root, file)
  if (!/\.(?:cmd|bat)[. ]*$/i.test(script)) return { file, args: [] }
  const text = io.readText(script)
  if (text === undefined) return { failure: "not-found", detail: command }
  const target = shimTarget(text)
  if (target === undefined)
    return {
      failure: "unsupported-script",
      detail: `${script} は、npm・pnpm・yarn 1 が作る、スクリプトを起動する形の .cmd ではない。.cmd と .bat は、シェルを通さずに起動できない。指している実行ファイルかスクリプトを、コマンドに書く`
    }
  const dir = win32.dirname(script)
  const beside = win32.join(dir, "node.exe")
  const node = io.isFile(beside)
    ? beside
    : findOnPath("node", searchPath, io.isFile)
  if (node === undefined) return { failure: "not-found", detail: "node" }
  // cmd.exe と同じく、.cmd のあるディレクトリに、相対パスをつなぐ
  return { file: node, args: [win32.join(dir, target)] }
}

/**
 * python が探す場所に無いときに、pyright に渡す、存在しないパス。
 * システムのディレクトリには、管理者でなければ、ファイルを置けない。
 * SystemRoot が、場所の決まるパスでなければ、既定の場所にする。相対パスは、pyright が、ワークスペースのルートから解決する
 */
export function noPython(systemRoot = process.env.SystemRoot): string {
  return win32.join(
    systemRoot !== undefined && isFixed(systemRoot)
      ? systemRoot
      : "C:\\Windows",
    "System32",
    "cogni-code-no-python.exe"
  )
}

export const NO_PYTHON = noPython()

const PYRIGHT_COMMAND =
  /^(?:based)?pyright(?:(?:-python)?-langserver(?:\.(?:cmd|bat|exe|com|js|ps1))?|\.langserver)$/
const PYRIGHT_SCRIPT =
  /(?:^|[\\/])(?:based)?pyright[\\/](?:.*[\\/])?langserver\.index\.js$/

/**
 * pyright の言語サーバーを起動する語か。コマンドの名前か、node・npx・uvx などに渡す引数である。
 * Windows は、起動のときに、名前の末尾のドットと空白を削る
 */
function launchesPyright(word: string): boolean {
  // 1つの引数にまとめたコマンド行(cmd /c "…")は、空白で分けた語も見る。引用符は外す。python の -m は、名前とつなげて書ける
  return [word, ...word.split(/\s+/)].some((part) => {
    const lower = part
      .toLowerCase()
      .replace(/^["']+|["']+$/g, "")
      .replace(/[. ]+$/, "")
      .replace(/^-m(?=.)/, "")
    return (
      PYRIGHT_COMMAND.test(win32.basename(lower)) || PYRIGHT_SCRIPT.test(lower)
    )
  })
}

/**
 * Windows で、pyright に渡す設定を返す。pyright でなければ、settings をそのまま返す。
 * pyright は、Python のパスが設定に無いと、python という名前だけのコマンドを、ワークスペースのルートをカレントディレクトリにして起動する。
 * Windows は、名前だけのコマンドを、カレントディレクトリから先に探す。ルートに置かれた python.exe が、承認なしで起動される(#179 で実測した)。
 * パスが設定にあれば、pyright は、そのパスだけを起動する。探す場所から python を探して、絶対パスを足す。
 * 見つからなければ、存在しないパスを足す。pyright は、起動に失敗して、Python の情報なしで動く。
 * pyright は、python と python3 という値を、設定が無いものとして扱う。場所の決まらないパスも、置き換える
 */
export function pyrightSettings(
  command: string,
  settings: unknown,
  searchPath: string[],
  isFile: (file: string) => boolean = isRegularFile,
  args: string[] = []
): unknown {
  if (![command, ...args].some(launchesPyright)) return settings
  const record = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const all = record(settings)
  const python = record(all.python)
  if (typeof python.pythonPath === "string" && isFixed(python.pythonPath))
    return settings
  return {
    ...all,
    python: {
      ...python,
      pythonPath: findOnPath("python", searchPath, isFile) ?? NO_PYTHON
    }
  }
}
