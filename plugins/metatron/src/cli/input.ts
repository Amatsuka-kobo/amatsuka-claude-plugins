// 文書ファイルの読み取り(契約 §12)。

import fs from "node:fs"
import { pathInside, readRealFile, realFileInside } from "../lib/inside-root.js"

export interface DocumentRead {
  path: string
  exists: boolean
  text: string
  /** 実体が docRoot の外か、通常のファイルでないため読まなかった。 */
  outside: boolean
  /** 存在しない以外の理由で読めなかった場合の 1 行説明。 */
  warnings: string[]
}

/** フォルダ自体が docRoot の外を指すときの説明。 */
export function outsideFolderMessage(dir: string): string {
  return `${dir} の実体が、metatron.config.json のあるフォルダの外にあるため、走査しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`
}

/** readDocument が outside を返した文書の説明。 */
export function outsideDocumentMessage(filePath: string): string {
  return `${filePath} の実体が、metatron.config.json のあるフォルダの中の通常のファイルではないため、扱いません。そのフォルダの外を指すシンボリックリンクや、フォルダになっていないか確かめてください。`
}

/** 文書ファイルの読み取り。存在しない場合も読めない場合も例外を投げない。 */
export function readDocument(filePath: string, root: string): DocumentRead {
  try {
    // docRoot の外を指す symlink の先は読まない。本文が会話へ出る。
    // 読むのは確かめた実体パスにする。確かめた後にリンクを差し替えられても、外を読まない。
    // フォルダごと外を指すときと、外を指す切れたリンクは、未作成にしない。
    // 未作成にすると、新しく作る内容がリンクの先(外)に書かれる。
    const outside: DocumentRead = {
      path: filePath,
      exists: false,
      text: "",
      outside: true,
      // 呼び出し元が outside を理由にして返すので、警告には入れない。
      warnings: []
    }
    if (!pathInside(filePath, root)) return outside
    const real = realFileInside(filePath, root)
    if (real === null) {
      // 行き着く先が中で、まだ無いなら未作成(ENOENT)。あるのに通常のファイルでなければ outside。
      fs.statSync(filePath)
      return outside
    }
    // 開けなければ、その理由の警告で未作成として扱う(下の catch)。
    const buf = readRealFile(real)
    if (buf === null) return outside
    return {
      path: filePath,
      exists: true,
      text: buf.toString("utf8"),
      outside: false,
      warnings: []
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    const warnings =
      code === "ENOENT"
        ? []
        : [
            `${filePath} を読めませんでした(${code ?? "unknown"})。未作成として扱います。`
          ]
    return {
      path: filePath,
      exists: false,
      text: "",
      outside: false,
      warnings
    }
  }
}
