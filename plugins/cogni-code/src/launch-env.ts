import { posix, win32 } from "node:path"
import { viaProcCwd, windowsPathEntries } from "./windows-command.js"

type Env = Record<string, string | undefined>

/**
 * 言語サーバーのコマンドを探す場所と、子プロセスに渡す環境変数を決める。
 * カレントディレクトリがワークスペースルートになるので、PATH の空の要素と相対パスの要素は、ワークスペースの中を指す。
 * 信頼しないリポジトリの実行ファイルを起動しないよう、場所の決まる絶対パスの要素だけを残す。
 * Windows の環境変数の名前は、大文字と小文字を区別しない。プロセスの環境変数は Path で、設定には PATH とも Path とも書ける
 */
export function launchEnv(options: {
  definitionEnv: Record<string, string> | undefined
  processEnv: Env
  root: string
  /** node のあるディレクトリ */
  execDir: string
  /** セッションのリポジトリか、その worktree か */
  preferLocalBin: boolean
  windows: boolean
}): { searchPath: string[]; env: Env } {
  const { definitionEnv, processEnv, root, execDir, preferLocalBin, windows } =
    options
  const merged = new Map<string, [string, string | undefined]>()
  // 同じ名前は、後の値(設定)が残る。Windows では、大文字と小文字だけが違う名前も、同じ名前である
  for (const source of [processEnv, definitionEnv ?? {}])
    for (const [name, value] of Object.entries(source))
      merged.set(windows ? name.toUpperCase() : name, [name, value])
  const value = merged.get("PATH")?.[1] ?? ""
  const paths = windows
    ? windowsPathEntries(value)
    : value
        .split(posix.delimiter)
        // /proc の cwd を通る要素は、絶対パスの形でも、カレントディレクトリを指す
        .filter((entry) => entry.startsWith("/") && !viaProcCwd(entry))
  // 要素が残らないと、PATH が空になり、カレントディレクトリから探される。node のあるディレクトリを入れる。
  // node_modules/.bin のスクリプトが node を見つけるためにも要る
  if (paths.length === 0) paths.push(execDir)
  if (preferLocalBin)
    paths.unshift((windows ? win32 : posix).join(root, "node_modules", ".bin"))
  merged.delete("PATH")
  const env: Env = Object.fromEntries(merged.values())
  env.PATH = paths.join(windows ? win32.delimiter : posix.delimiter)
  return { searchPath: paths, env }
}
