import { constants } from "node:fs"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"

/** 読もうとしたものが、確かめた通常のファイルではなかった */
export class NotRegularFileError extends Error {
  constructor(file: string, reason: string) {
    super(`${file}: ${reason}`)
    this.name = "NotRegularFileError"
  }
}

/**
 * file: の URI を、この機器のパスに直す。直せなければ undefined。
 * ほかのホストを指す URI は、直さない。Windows では \\\\host\\share の形のパスになり、開くだけで、そのホストへ接続する。
 */
export function localFileOf(
  uri: string,
  windows = process.platform === "win32"
): string | undefined {
  if (!uri.startsWith("file:")) return undefined
  try {
    const file = fileURLToPath(uri, { windows })
    return file.startsWith("\\\\") ? undefined : file
  } catch {
    return undefined
  }
}

/**
 * 通常のファイルだけを UTF-8 として読む。file は realpath 済みの絶対パスで渡す。
 * 許可を確かめてから読むまでの間に、FIFO やシンボリックリンクへ差し替えられることがある。
 * リンクをたどらず、止まらない方法で開き、開いたものが確かめたファイルかを、読む前と読んだ後に見る。
 * Linux では、開いたものの実際の場所をカーネルに聞くので、差し替えに左右されない。
 * macOS と Windows には、その手段が無い。照合のたびに状態を入れ替える競合は、難しくなるが、残る。
 * BOM は除かない。UTF-8 として不正なバイトは U+FFFD になる。
 */
export async function readRegularFile(file: string): Promise<string> {
  let handle: fs.FileHandle | undefined
  try {
    // Windows には O_NOFOLLOW と O_NONBLOCK の定数が無い。リンクは、開いた後の照合で拒む
    handle = await fs.open(
      file,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0)
    )
    // Windows のファイルの番号は、53ビットを超える。数値では下位が丸められ、別のファイルが同じに見える
    const opened = await handle.stat({ bigint: true })
    if (!opened.isFile()) {
      throw new NotRegularFileError(file, "通常のファイルではない")
    }
    await verifyOpened(file, handle, opened)
    const text = (await handle.readFile()).toString("utf8")
    await verifyOpened(file, handle, opened)
    return text
  } catch (err) {
    if (err instanceof NotRegularFileError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new NotRegularFileError(file, `読めない(${reason})`)
  } finally {
    await handle?.close()
  }
}

/** 開いたものが、今も file の場所にある同じファイルかを確かめる。違えば例外にする */
async function verifyOpened(
  file: string,
  handle: fs.FileHandle,
  opened: { dev: bigint; ino: bigint }
): Promise<void> {
  const now = await fs.stat(file, { bigint: true })
  const same =
    now.dev === opened.dev &&
    now.ino === opened.ino &&
    (await fs.realpath(file)) === file &&
    // 上の2つは、別々の時点のパスを見る。間で親のディレクトリを戻されると、両方を通る
    (process.platform !== "linux" ||
      (await fs.readlink(`/proc/self/fd/${handle.fd}`)) === file)
  if (!same) {
    throw new NotRegularFileError(file, "確かめた後に、別のものに替わった")
  }
}
