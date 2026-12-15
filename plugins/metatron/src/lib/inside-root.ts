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
 * 権限などで開けないときは例外をそのまま投げ、呼び出し元が理由を伝える。
 */
export function readRealFile(real: string): Buffer | null {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  let fd: number
  try {
    // O_NONBLOCK: FIFO に差し替えられても open で止まらない。
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return null
    throw error
  }
  try {
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : null
  } finally {
    fs.closeSync(fd)
  }
}

function errno(code: string, message: string): NodeJS.ErrnoException {
  const err: NodeJS.ErrnoException = new Error(`${code}: ${message}`)
  err.code = code
  return err
}

// リンクの値の区切り。POSIX では `\` はファイル名の文字である。
const LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/

/**
 * p をリンクをたどって解決したパス。まだ無い部分は、最も近い実在の祖先の実体の下にそのまま付ける。
 * 切れたリンクは、その指す先をたどる。たどったリンクが解決全体で 40 を超えたら ELOOP を投げる
 * (カーネルの上限と同じ数え方。循環や、同じリンクを何度も書いた値で止まらないようにする)。
 * 実在しない要素の後の `..` はカーネルと同じく解けないので ENOENT を投げる。
 */
export function resolveLoose(p: string, followed = { links: 0 }): string {
  try {
    return fs.realpathSync(p)
  } catch {
    // 続けて下で解決する
  }
  const parent = path.dirname(p)
  if (parent === p) return p
  let link: string | null = null
  try {
    if (fs.lstatSync(p).isSymbolicLink()) link = fs.readlinkSync(p)
  } catch {
    // 無い・見えない要素は、名前のまま親の下に付ける
  }
  if (link === null) {
    return path.join(resolveLoose(parent, followed), path.basename(p))
  }
  followed.links++
  if (followed.links > 40) {
    throw errno("ELOOP", `too many symbolic links encountered, '${p}'`)
  }
  // リンクの値は要素ごとに解く。`..` は、手前の要素のリンクを解いた物理パスの親へ移る(カーネルと同じ)。
  let current = path.isAbsolute(link)
    ? path.parse(path.resolve(link)).root
    : resolveLoose(parent, followed)
  for (const segment of link.split(LINK_SEPARATOR)) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      if (!isDirectory(current)) {
        throw errno("ENOENT", `no such directory before '..', '${current}'`)
      }
      current = path.dirname(current)
    } else {
      current = resolveLoose(path.join(current, segment), followed)
    }
  }
  return current
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * p の行き着く先が root の実体と同じか、その中にあるか。p やその途中がまだ無くても判定する。
 * フォルダや文書が外を指すリンクだと、読む境界や書き込み先ごと外へ移るので、先に確かめる。
 */
export function pathInside(p: string, root: string): boolean {
  try {
    const relative = path.relative(fs.realpathSync(root), resolveLoose(p))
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
