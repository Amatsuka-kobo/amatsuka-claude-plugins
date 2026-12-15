// テスト用の故障注入。`lib/inside-root.ts` の `realFileInside` を、確かめた直後に
// 文書のリンク(SWAP_LINK)を外のファイル(SWAP_TARGET)へ向け直す実装へ差し替える。
//
// 確かめてから読むまでの間にリンクを差し替えられる競合は、通常の入力では決まって再現できない。
// 読むのが確かめた実体パスなら、差し替えられても外の本文は入らない。この不変条件を確かめる。
//
// 使い方: 子プロセスへ `NODE_OPTIONS="--import <このファイルの file: URL>"` と
// SWAP_LINK・SWAP_TARGET を渡す。拡張子が .mjs なのは fault-config.mjs と同じ理由である。

import { registerHooks } from "node:module"

const source = `
import fs from "node:fs"
import path from "node:path"
export function realFileInside(file, root) {
  let result = null
  try {
    const real = fs.realpathSync(file)
    const relative = path.relative(fs.realpathSync(root), real)
    if (fs.statSync(real).isFile() && relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)) result = real
  } catch {}
  // 設定ファイルなど、文書のリンク以外の確認では差し替えない。
  if (path.resolve(file) === path.resolve(process.env.SWAP_LINK)) {
    fs.rmSync(process.env.SWAP_LINK)
    fs.symlinkSync(process.env.SWAP_TARGET, process.env.SWAP_LINK)
  }
  return result
}
export function readRealFile(real) {
  try {
    return fs.readFileSync(real)
  } catch {
    return null
  }
}
export function resolveLoose(p) {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}
export function pathInside() {
  return true
}
export function outsideRootWarning(relative) {
  return relative
}
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/lib/inside-root.ts")) {
      return { format: "module", shortCircuit: true, source }
    }
    return nextLoad(url, context)
  }
})
