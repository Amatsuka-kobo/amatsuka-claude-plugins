// Codex CLI の apply_patch が受け取るパッチの文面から、ファイルごとの書いた本文を取り出す。
// 形式は「*** Begin Patch」から「*** End Patch」までで、ファイルごとに
// 「*** Add File: <パス>」「*** Update File: <パス>」「*** Delete File: <パス>」の行で始まる。
// 本文の行は、先頭の1字が「+」(足した行)、「-」(消した行)、空白(前後の行)のどれかである。

export type PatchedFile = {
  /** パッチに書かれたパス。作業ディレクトリからの相対のことが多い */
  path: string
  /** 新しく作ったファイルか。true なら本文がファイルの全体である */
  whole: boolean
  /** 足した行を、連続するまとまりごとに連結した本文 */
  bodies: string[]
}

const FILE_HEADER = /^\*\*\* (Add|Update|Delete) File: (.+)$/
const MOVE_TO = /^\*\*\* Move to: (.+)$/

/** パッチの文面を読み、足した行のあるファイルだけを返す。パッチの形でなければ空の配列を返す */
export function parsePatch(patch: string): PatchedFile[] {
  const files: PatchedFile[] = []
  let current: PatchedFile | null = null
  let run: string[] = []
  const closeRun = () => {
    if (current && run.length > 0) current.bodies.push(`${run.join("\n")}\n`)
    run = []
  }
  const closeFile = () => {
    closeRun()
    if (current && current.bodies.length > 0) files.push(current)
    current = null
  }
  for (const line of patch.split(/\r?\n/)) {
    const header = FILE_HEADER.exec(line)
    if (header) {
      closeFile()
      // 消したファイルには足した行が無いので、対象にしない
      if (header[1] !== "Delete")
        current = {
          path: (header[2] as string).trim(),
          whole: header[1] === "Add",
          bodies: []
        }
      continue
    }
    if (line.startsWith("*** End Patch")) break
    if (!current) continue
    const moved = MOVE_TO.exec(line)
    if (moved) {
      // 名前を変えたファイルは、書き込み後に在るパスで読む
      current.path = (moved[1] as string).trim()
      continue
    }
    if (line.startsWith("+")) run.push(line.slice(1))
    else closeRun()
  }
  closeFile()
  return files
}
