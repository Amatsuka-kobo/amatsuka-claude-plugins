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

/** 開いた後に、ファイルが別のものに替わった */
class ReplacedError extends NotRegularFileError {
  constructor(file: string) {
    super(file, "確かめた後に、別のものに替わった")
  }
}

/** \\\\host\\share\\… の形のパスの、ホストと共有の部分。ASCII の大文字を小文字にして返す。その形でなければ undefined */
function shareOf(file: string): string | undefined {
  const share = /^\\\\[^\\]+\\[^\\]+/.exec(file)?.[0]
  // \\.\ と \\?\ は、機器の名前の空間である。後ろに、別のホストを書ける
  if (share === undefined || /^\\\\[.?]\\/.test(share)) return undefined
  // 小文字にすると同じになる別の文字(U+212A など)を、同じ名前にしない
  return share.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

/**
 * file: の URI を、この機器のパスに直す。直せなければ undefined。
 * ほかのホストを指す URI は、直さない。Windows では \\\\host\\share の形のパスになり、開くと、そのホストへ接続すると推定する。
 * base(対象の文書やワークスペースのパス)と同じホストの同じ共有にあるパスは、直す。そのホストへは、既に接続している。
 */
export function localFileOf(
  uri: string,
  base?: string,
  windows = process.platform === "win32"
): string | undefined {
  if (!/^file:/i.test(uri)) return undefined
  try {
    const file = fileURLToPath(uri, { windows })
    if (!file.startsWith("\\\\")) return file
    const share = shareOf(file)
    const allowed = base === undefined ? undefined : shareOf(base)
    return share !== undefined && share === allowed ? file : undefined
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
  try {
    return await readOnce(file)
  } catch (err) {
    // エディタは、ファイルを置き換えて保存する。開いた後に替わったら、1度だけ読み直す
    if (!(err instanceof ReplacedError)) throw err
    return await readOnce(file)
  }
}

async function readOnce(file: string): Promise<string> {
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
    if (!(await isOpenedAt(file, handle, opened))) throw new ReplacedError(file)
    const text = (await handle.readFile()).toString("utf8")
    if (!(await isOpenedAt(file, handle, opened))) throw new ReplacedError(file)
    return text
  } catch (err) {
    if (err instanceof NotRegularFileError) throw err
    const reason = err instanceof Error ? err.message : String(err)
    throw new NotRegularFileError(file, `読めない(${reason})`)
  } finally {
    // 閉じるときの失敗で、上の例外を消さない
    await handle?.close().catch(() => {})
  }
}

/** パスにファイルが無いことを表すエラーなら undefined を返し、ほかは投げ直す */
function missing(err: unknown): undefined {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  if (code === "ENOENT" || code === "ENOTDIR") return undefined
  throw err
}

/** 開いたものが、今も file の場所にある同じファイルかを確かめる */
async function isOpenedAt(
  file: string,
  handle: fs.FileHandle,
  opened: { dev: bigint; ino: bigint }
): Promise<boolean> {
  // 消してから作る形の置き換えでは、間で、パスにファイルが無い
  const now = await fs.stat(file, { bigint: true }).catch(missing)
  if (now === undefined) return false
  return (
    now.dev === opened.dev &&
    now.ino === opened.ino &&
    (await fs.realpath(file).catch(missing)) === file &&
    // 上の2つは、別々の時点のパスを見る。間で親のディレクトリを戻されると、両方を通る
    (process.platform !== "linux" ||
      (await fs.readlink(`/proc/self/fd/${handle.fd}`)) === file)
  )
}
