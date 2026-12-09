// Codex CLI の apply_patch が受け取るパッチの文面から、書き込み先のパスを取り出す。
// パッチは、ファイルごとに「*** Add File: <パス>」「*** Update File: <パス>」
// 「*** Delete File: <パス>」の行で始まる。名前を変えるときは「*** Move to: <パス>」が続く。

const TARGET = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/

/** パッチが作る・書き換える・消す・移す先のパス。パッチの形でなければ空の配列を返す。 */
export function patchPaths(patch: string): string[] {
  const paths: string[] = []
  for (const line of patch.split(/\r?\n/)) {
    const hit = TARGET.exec(line)
    if (hit) paths.push((hit[1] as string).trim())
  }
  return paths.filter((p) => p !== "")
}
