import fs from "node:fs"
import path from "node:path"

/**
 * file の実体が root の実体の中の通常のファイルか。無い・読めないときも false。
 * symlink がリポジトリの外(秘密鍵など)を指していると、中身を注入したりリポジトリへ写したりしてしまう。
 */
export function isRegularFileInside(file: string, root: string): boolean {
  try {
    const real = fs.realpathSync(file)
    const relative = path.relative(fs.realpathSync(root), real)
    return (
      fs.statSync(real).isFile() &&
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    )
  } catch {
    return false
  }
}

/** isRegularFileInside で外れた文書の警告。 */
export function outsideRootWarning(relative: string): string {
  return `${relative} の実体がリポジトリの中の通常のファイルではないため、注入しません。リポジトリの外を指すシンボリックリンクになっていないか確かめてください。`
}
