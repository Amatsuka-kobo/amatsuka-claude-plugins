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
 * コマンドが、ワークスペースの中のファイルを指し得るか。名前でも、場所の決まる絶対パスでもないものが当たる。
 * 言語サーバーは、ワークスペースルートをカレントディレクトリにして起動するので、ルートからの相対で解決される。
 * Windows の C:name と \name も、今のドライブや、ドライブごとの今のディレクトリで、指す先が変わる
 */
export function pointsIntoWorkspace(
  command: string,
  windows = process.platform === "win32"
): boolean {
  if (windows) return !isBareName(command) && !isFixed(command)
  return command.includes("/") && !command.startsWith("/")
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

/** node でスクリプトを起動する行。先頭は、npm の台本が付ける決まった前置きか、@ か、何も無い */
const SHIM_LAUNCH =
  /^(?:@|endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & )?(?:"%_prog%"|"%~dp0\\node\.exe"|"%dp0%\\node\.exe"|node)\s+"%(?:~dp0|dp0%)\\([^"%]+)"\s+%\*$/

/**
 * npm・pnpm・yarn が作る .cmd が、node で起動するスクリプトのパスを返す。.cmd のあるディレクトリからの相対である。
 * .cmd と .bat は、シェルを通さないと起動できない。シェルを通すと、引数の記号が、別のコマンドとして実行され得る。
 * 台本を読み、指すスクリプトを node で直接起動する。
 * 引数を受け渡す行(%* を含む行)が、どれも「node で、同じスクリプトを、引数をそのまま付けて起動する」形のときだけ返す。
 * 台本が足す引数や、続けて実行するコマンドがあれば、返さない。承認のダイアログに出ないものを、起動に混ぜない
 */
export function shimTarget(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes("%*"))
  const targets = new Set<string | undefined>(
    lines.map((line) => SHIM_LAUNCH.exec(line)?.[1])
  )
  if (targets.size !== 1) return undefined
  return [...targets][0]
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
 * node は、.cmd の隣の node.exe か、探す場所の node を使う。台本と同じ選び方である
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
  if (!/\.(?:cmd|bat)$/i.test(file)) return { file, args: [] }
  const script = win32.resolve(root, file)
  const text = io.readText(script)
  if (text === undefined) return { failure: "not-found", detail: command }
  const target = shimTarget(text)
  if (target === undefined)
    return {
      failure: "unsupported-script",
      detail: `${script} は、npm・pnpm・yarn が作る形の .cmd ではない。.cmd と .bat は、シェルを通さずに起動できない。指している実行ファイルかスクリプトを、コマンドに書く`
    }
  const dir = win32.dirname(script)
  const beside = win32.join(dir, "node.exe")
  const node = io.isFile(beside)
    ? beside
    : findOnPath("node", searchPath, io.isFile)
  if (node === undefined) return { failure: "not-found", detail: "node" }
  return { file: node, args: [win32.resolve(dir, target)] }
}
