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
 * 確かめた後に実体パスそのものや親のディレクトリをリンクへ差し替えられても、外を読まない。
 * 開いたものが実体パスにあるかを照合できないときも null。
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
    const opened = fs.fstatSync(fd, { bigint: true })
    if (!opened.isFile() || !isOpenedAt(real, fd, opened)) return null
    return fs.readFileSync(fd)
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * 開いたもの(fd)が、今も実体パス real にある同じファイルか。
 * O_NOFOLLOW は最後の要素しか守らず、親のディレクトリのリンクはたどる。
 * ponytail: macOS と Windows では照合のたびに入れ替える競合が残る。Linux は /proc でカーネルに聞く。
 */
function isOpenedAt(
  real: string,
  fd: number,
  opened: { dev: bigint; ino: bigint }
): boolean {
  try {
    const now = fs.statSync(real, { bigint: true })
    return (
      now.dev === opened.dev &&
      now.ino === opened.ino &&
      fs.realpathSync(real) === real &&
      // 上の2つは別々の時点のパスを見る。間で親のディレクトリを戻されると両方を通る。
      (process.platform !== "linux" ||
        fs.readlinkSync(`/proc/self/fd/${fd}`) === real)
    )
  } catch {
    return false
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
 * p をリンクをたどって解決したパス。realpath と同じく、要素を前から 1 つずつ処理する。
 * まだ無い要素からは、残りの要素をそのまま付ける(切れたリンクは、その指す先をたどる)。
 * たどったリンクが 40 を超えたら ELOOP、実在しない要素の後の `..` は ENOENT を投げる
 * (カーネルと同じく解けない)。時間は要素とリンクの値の長さの合計に比例する。
 */
export function resolveLoose(p: string): string {
  const absolute = path.resolve(p)
  let resolved = path.parse(absolute).root
  // 処理を待つ要素。先頭から取り出し、リンクの値は先頭へ差し込む。
  const pending = absolute
    .slice(resolved.length)
    .split(LINK_SEPARATOR)
    .reverse()
  let missing = false
  let links = 0
  while (pending.length > 0) {
    const segment = pending.pop() as string
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      if (missing) {
        throw errno("ENOENT", `no such directory before '..', '${resolved}'`)
      }
      resolved = path.dirname(resolved)
      continue
    }
    const next = path.join(resolved, segment)
    if (missing) {
      resolved = next
      continue
    }
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(next)
    } catch {
      // 無い・見えない要素から先は、名前のまま付ける
      missing = true
      resolved = next
      continue
    }
    if (!stat.isSymbolicLink()) {
      resolved = next
      continue
    }
    links++
    if (links > 40) {
      throw errno("ELOOP", `too many symbolic links encountered, '${p}'`)
    }
    const link = fs.readlinkSync(next)
    // 絶対パスの値は、ルート(Windows ならドライブを含む)から辿り直す。
    const linkRoot = path.parse(link).root
    if (linkRoot !== "") resolved = path.resolve(linkRoot)
    const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR)
    for (let k = parts.length - 1; k >= 0; k--) pending.push(parts[k] as string)
  }
  return resolved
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

/** 実体が外にある、または通常のファイルでない文書の警告。 */
export function outsideRootWarning(relative: string): string {
  return `${relative} の実体が、metatron.config.json のあるフォルダの中の通常のファイルではないため、注入しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`
}
