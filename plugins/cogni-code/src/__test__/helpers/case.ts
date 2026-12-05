import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { RM } from "./rm.js"

/** 英字の大文字と小文字を入れ替える */
export const swapCase = (text: string): string =>
  text.replace(/[a-zA-Z]/g, (c) =>
    c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()
  )

/** 一時ディレクトリのファイルシステムが、大文字と小文字を区別しないか。Windows と macOS の既定である */
export const CASE_INSENSITIVE = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cogni-case-"))
  try {
    fs.writeFileSync(path.join(dir, "probe"), "")
    return fs.existsSync(path.join(dir, "PROBE"))
  } catch {
    return false
  } finally {
    fs.rmSync(dir, RM)
  }
})()

/**
 * 同じファイルを指す、表記の違う URI。大文字と小文字を入れ替える。
 * Windows では、ドライブ文字の後のコロンを %3A にする。VS Code 系の言語サーバーが、この形で返す
 */
export const oddUri = (file: string): string =>
  pathToFileURL(swapCase(file)).href.replace(
    /^file:\/\/\/([a-zA-Z]):/,
    "file:///$1%3A"
  )
