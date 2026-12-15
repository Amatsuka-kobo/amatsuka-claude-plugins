// テスト用の故障注入。`lib/inside-root.ts` の `realFileInside` を、確かめた直後に
// SWAP_LINK をリンクに作り直し、SWAP_TARGET へ向ける実装へ差し替える。
// SWAP_LINK には、文書のリンク・確かめた実体パス・その親のディレクトリのどれかを渡す。
// ほかの関数は元の実装を使う。
//
// 確かめてから読むまでの間にリンクを差し替えられる競合は、通常の入力では決まって再現できない。
// 確かめた実体パスをリンクをたどらずに開くなら、どちらを差し替えられても外の本文は入らない。
// この不変条件を確かめる。
//
// 使い方: 子プロセスへ `NODE_OPTIONS="--import <このファイルの file: URL>"` と
// SWAP_LINK・SWAP_TARGET を渡す。拡張子が .mjs なのは fault-config.mjs と同じ理由である。

import { registerHooks } from "node:module"

// 元の実装は、クエリを付けた URL で読み込む。差し替えの対象から外れる。
const ORIGINAL = "?fault-swap-link-original"

const source = (url) => `
import fs from "node:fs"
import path from "node:path"
import { realFileInside as original } from ${JSON.stringify(url + ORIGINAL)}
export * from ${JSON.stringify(url + ORIGINAL)}
export function realFileInside(file, root) {
  const result = original(file, root)
  // 設定ファイルなど、SWAP_LINK にかかわらない確認では差し替えない。
  const swap = path.resolve(process.env.SWAP_LINK)
  const hit =
    path.resolve(file) === swap ||
    result === swap ||
    (result?.startsWith(swap + path.sep) ?? false)
  if (hit) {
    // 親のディレクトリは名前を変えて残し、同じ名前のリンクを作る。
    if (fs.lstatSync(swap).isDirectory()) fs.renameSync(swap, swap + ".bak")
    else fs.rmSync(swap)
    fs.symlinkSync(process.env.SWAP_TARGET, swap)
  }
  return result
}
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/lib/inside-root.ts")) {
      return { format: "module", shortCircuit: true, source: source(url) }
    }
    return nextLoad(url, context)
  }
})
