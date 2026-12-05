import { constants } from "node:fs"
import fs from "node:fs/promises"

/** 読もうとしたものが、確かめた通常のファイルではなかった */
export class NotRegularFileError extends Error {
  constructor(file: string, reason: string) {
    super(`${file}: ${reason}`)
    this.name = "NotRegularFileError"
  }
}

/**
 * 通常のファイルだけを UTF-8 として読む。file は realpath 済みの絶対パスで渡す。
 * 許可を確かめてから読むまでの間に、FIFO やシンボリックリンクへ差し替えられることがある。
 * リンクをたどらず、止まらない方法で開き、開いたものが確かめたファイルかを見てから読む。
 * Windows には、リンクをたどらない指定と、止まらない指定が無い。リンクは、開いた後の照合で拒む。
 * BOM は除かない。UTF-8 として不正なバイトは U+FFFD になる。
 */
export async function readRegularFile(file: string): Promise<string> {
  let handle: fs.FileHandle | undefined
  try {
    handle = await fs.open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    // Windows のファイルの番号は、53ビットを超える。数値では下位が丸められ、別のファイルが同じに見える
    const opened = await handle.stat({ bigint: true })
    if (!opened.isFile()) {
      throw new NotRegularFileError(file, "通常のファイルではない")
    }
    // 親ディレクトリがリンクに差し替えられていないかを、開いた後に確かめる
    const now = await fs.stat(file, { bigint: true })
    if (
      (await fs.realpath(file)) !== file ||
      now.dev !== opened.dev ||
      now.ino !== opened.ino
    ) {
      throw new NotRegularFileError(file, "確かめた後に、別のものに替わった")
    }
    return (await handle.readFile()).toString("utf8")
  } catch (err) {
    if (err instanceof NotRegularFileError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new NotRegularFileError(file, `読めない(${reason})`)
  } finally {
    await handle?.close()
  }
}
