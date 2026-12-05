import { statSync } from "node:fs"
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
const isFixed = (dir: string): boolean =>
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

// ponytail: 探すのは .com と .exe だけ。.cmd と .bat は、シェルを通さないと起動できない(#161)
const EXTENSIONS = [".com", ".exe"]

/**
 * 名前だけのコマンドを、探す場所の順に探し、見つけた実行ファイルの絶対パスを返す。無ければ undefined。
 * 絶対パスでない探す場所は、使わない。名前でない文字列は、探さない
 */
export function findOnPath(
  command: string,
  searchPath: string[],
  isFile: (file: string) => boolean = isRegularFile
): string | undefined {
  if (!isBareName(command) || command === "") return undefined
  // 拡張子の無い名前は、実行できるファイルではない
  const names = [
    ...(win32.extname(command) === "" ? [] : [command]),
    ...EXTENSIONS.map((ext) => command + ext)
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
