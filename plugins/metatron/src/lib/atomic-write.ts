// 正本(ARCHITECTURE)への書き込みを一時ファイル + rename で行う。
//
// 途中で失敗しても正本は元のバイト列のまま残り、一時ファイルも残さない。
// 例外は包まずにそのまま投げ直す。扱いは呼び出し側が決める。

import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { resolveLoose } from "./inside-root.js"

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

/**
 * 書き込む実体のパスを返す。symlink は辿った先へ書き、リンクそのものは潰さない。
 *
 * 実体がまだ無い symlink は `realpathSync` が ENOENT になるので、resolveLoose でリンクを辿る。
 * 相対のリンクは親のリンクを解いた物理パスから解決するので、pathInside の判定と書き込み先が一致する。
 */
function resolveWriteTarget(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch (error) {
    if (errnoCode(error) !== "ENOENT") throw error
  }
  return resolveLoose(path.resolve(target))
}

// 書き込み先は解決済みの実体パスなので、lstat で見る。リンクに差し替えられていても、その先を見ない。
function existingIsDirectory(filePath: string): boolean {
  try {
    return fs.lstatSync(filePath).isDirectory()
  } catch {
    return false
  }
}

function existingMode(filePath: string): number | null {
  try {
    const stat = fs.lstatSync(filePath)
    // リンクのモードも、その先のモードも写さない。
    return stat.isSymbolicLink() ? null : stat.mode & 0o7777
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return null
    throw error
  }
}

export function writeFileAtomic(target: string, data: string | Buffer): void {
  replaceFileAtomic(resolveWriteTarget(target), data)
}

/**
 * dest をリンクをたどらずに置き換える。dest がリンクに差し替えられていれば、リンクそのものを置き換え、
 * その先は書き換えない。照合で読んだ実体パスへ書くときに使う。
 */
export function replaceFileAtomic(dest: string, data: string | Buffer): void {
  // 書き込み先がフォルダなら、隣(フォルダの親)に一時ファイルを作る前に止める。
  if (existingIsDirectory(dest)) {
    const err: NodeJS.ErrnoException = new Error(
      `EISDIR: illegal operation on a directory, '${dest}'`
    )
    err.code = "EISDIR"
    throw err
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const mode = existingMode(dest)
  // 実体の隣に置くので、rename が別のファイルシステムへまたがらない
  const tmp = `${dest}.tmp-${crypto.randomUUID()}`
  try {
    fs.writeFileSync(tmp, data)
    if (mode !== null) fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, dest)
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // 後始末の失敗は握りつぶす
    }
    throw error
  }
}
