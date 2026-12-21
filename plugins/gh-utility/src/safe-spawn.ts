import { spawnSync } from "node:child_process"
import path from "node:path"

type Result = {
  status: number | null
  stdout: string
  stderr: string
  error?: Error
}

// git と gh を探す PATH は、絶対パスの要素だけに絞る。空の PATH を Node は「コマンドなし」と扱うが、
// Bun は既定の PATH で起動する。空の要素と相対の要素は cwd のコマンドを起動し得るので外す。
// 残らなければ起動せず、未インストールのときと同じ status: null を返す。
// Windows の PATH の名前は Path のことがあるので、大文字小文字を区別せずに探し、元の名前のまま差し替える
export function safeSpawn(
  command: string,
  args: string[],
  options: { cwd?: string } = {}
): Result {
  const key =
    Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH"
  const searchPath = (process.env[key] ?? "")
    .split(path.delimiter)
    .filter((e) => path.isAbsolute(e))
    .join(path.delimiter)
  if (searchPath === "") {
    return {
      status: null,
      stdout: "",
      stderr: "",
      error: new Error(`spawn ${command} ENOENT`)
    }
  }
  const res = spawnSync(command, args, {
    ...options,
    env: { ...process.env, [key]: searchPath },
    encoding: "utf8",
    windowsHide: true
  })
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    error: res.error
  }
}
