import fs from "node:fs"
import path from "node:path"

/**
 * file の実体が root の実体の中の通常のファイルなら、その実体パス。違う・無い・読めないときは null。
 * symlink がリポジトリの外(秘密鍵など)を指していると、中身を注入したりリポジトリへ写したりしてしまう。
 * 読むときは返った実体パスを読む。確かめた後にリンクを差し替えられても、外のファイルを読まない。
 */
export function realFileInside(file: string, root: string): string | null {
  try {
    const real = fs.realpathSync(file)
    const relative = path.relative(fs.realpathSync(root), real)
    const inside =
      fs.statSync(real).isFile() &&
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    return inside ? real : null
  } catch {
    return null
  }
}

/**
 * realFileInside が返した実体パスを、リンクをたどらずに開いて読む。通常のファイルでなければ null。
 * 確かめた後に実体パスそのものをリンクへ差し替えられても、外を読まない。
 */
export function readRealFile(real: string): Buffer | null {
  let fd: number
  try {
    fd = fs.openSync(
      real,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)
    )
  } catch {
    return null
  }
  try {
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : null
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * dir の実体が root の実体と同じか、その中にあるか。dir が無いときは true(読むものが無い)。
 * フォルダ自体が外を指すリンクだと、その下を読む境界ごと外へ移るので、先に確かめる。
 */
export function realDirInside(dir: string, root: string): boolean {
  let real: string
  try {
    real = fs.realpathSync(dir)
  } catch {
    return true
  }
  try {
    const relative = path.relative(fs.realpathSync(root), real)
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative))
    )
  } catch {
    return false
  }
}

/** realFileInside で外れた文書の警告。 */
export function outsideRootWarning(relative: string): string {
  return `${relative} の実体が、metatron.config.json のあるフォルダの中の通常のファイルではないため、注入しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`
}
