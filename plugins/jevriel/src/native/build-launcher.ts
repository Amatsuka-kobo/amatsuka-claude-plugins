import { execFileSync } from "node:child_process"
import { join } from "node:path"

/** mcp-launcher.c を zig で bin/cogni-code-mcp.exe 用の Windows x64 実行ファイルにする */
export function buildLauncher(source: string, output: string): void {
  let libDir: string
  // 別のバージョンの zig では .exe のバイト列が変わり、sha256 の照合が落ちる
  const version = execFileSync("zig", ["version"], { encoding: "utf8" }).trim()
  if (version !== "0.17.1") {
    throw new Error(
      `zig 0.17.1 is required to build the launcher (got ${version}). Run mise install and use the zig pinned in mise.toml.`
    )
  }
  try {
    const env = execFileSync("zig", ["env"], { encoding: "utf8" })
    const found = /\.lib_dir = "(.*)",/.exec(env)?.[1]
    if (!found) throw new Error("lib_dir not found in `zig env`")
    libDir = found
  } catch (error) {
    throw new Error(
      `zig 0.17.1 is required to build the launcher (mise install): ${String(error)}`
    )
  }
  execFileSync(
    "zig",
    [
      "cc",
      "-target",
      "x86_64-windows-gnu",
      "-Os",
      "-s",
      "-nostdlib",
      "-fno-stack-protector",
      "-fno-builtin",
      "-isystem",
      join(libDir, "libc/include/any-windows-any"),
      "-isystem",
      join(libDir, "include"),
      "-Wl,--entry,entry",
      "-o",
      output,
      source,
      "-lkernel32"
    ],
    { stdio: "inherit" }
  )
}

if (import.meta.main) {
  const [source, output] = process.argv.slice(2)
  if (!source || !output)
    throw new Error("usage: build-launcher.ts <source.c> <output.exe>")
  buildLauncher(source, output)
}
