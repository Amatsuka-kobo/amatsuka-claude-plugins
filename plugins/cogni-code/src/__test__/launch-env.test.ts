import { describe, expect, test } from "bun:test"
import { launchEnv } from "../launch-env.js"

const base = {
  definitionEnv: undefined as Record<string, string> | undefined,
  preferLocalBin: false
}

describe("launchEnv(Linux と macOS)", () => {
  const posix = {
    ...base,
    root: "/ws",
    execDir: "/opt/node/bin",
    windows: false
  }

  test("PATH から、絶対パスでない要素を除く", () => {
    const { searchPath, env } = launchEnv({
      ...posix,
      processEnv: { PATH: "/usr/bin::.:bin:/opt/x", HOME: "/home/u" }
    })
    expect(searchPath).toEqual(["/usr/bin", "/opt/x"])
    expect(env).toEqual({ PATH: "/usr/bin:/opt/x", HOME: "/home/u" })
  })

  test("PATH から、/proc の cwd を通る要素を除く。カレントディレクトリを指す", () => {
    const { searchPath } = launchEnv({
      ...posix,
      processEnv: {
        PATH: "/proc/self/cwd/bin:/usr/bin:/proc/thread-self/cwd:/proc/self/root/opt/x"
      }
    })
    expect(searchPath).toEqual(["/usr/bin", "/proc/self/root/opt/x"])
  })

  test("設定の env の PATH が、プロセスの PATH より優先する", () => {
    const { searchPath, env } = launchEnv({
      ...posix,
      processEnv: { PATH: "/usr/bin", A: "1" },
      definitionEnv: { PATH: "/custom", B: "2" }
    })
    expect(searchPath).toEqual(["/custom"])
    expect(env).toEqual({ PATH: "/custom", A: "1", B: "2" })
  })

  test("要素が残らなければ、node のあるディレクトリを入れる", () => {
    expect(
      launchEnv({ ...posix, processEnv: { PATH: ".:bin" } }).searchPath
    ).toEqual(["/opt/node/bin"])
    expect(launchEnv({ ...posix, processEnv: {} }).searchPath).toEqual([
      "/opt/node/bin"
    ])
  })

  test("信頼するワークスペースでは、node_modules/.bin を先頭に置く", () => {
    expect(
      launchEnv({
        ...posix,
        preferLocalBin: true,
        processEnv: { PATH: "/usr/bin" }
      }).searchPath
    ).toEqual(["/ws/node_modules/.bin", "/usr/bin"])
  })

  test("大文字と小文字の違う名前は、別の環境変数である", () => {
    const { searchPath, env } = launchEnv({
      ...posix,
      processEnv: { PATH: "/usr/bin", Path: "/other" }
    })
    expect(searchPath).toEqual(["/usr/bin"])
    expect(env).toEqual({ PATH: "/usr/bin", Path: "/other" })
  })
})

describe("launchEnv(Windows)", () => {
  const windows = {
    ...base,
    root: "D:\\ws",
    execDir: "C:\\node",
    windows: true
  }

  test("PATH を ; で分け、ドライブか共有で始まらない要素を除く", () => {
    const { searchPath, env } = launchEnv({
      ...windows,
      processEnv: {
        Path: "C:\\Windows;;.;bin;\\tools;C:rel;\\\\host\\share\\bin;D:/x"
      }
    })
    expect(searchPath).toEqual(["C:\\Windows", "\\\\host\\share\\bin", "D:/x"])
    // 子プロセスに渡す名前は、1つだけにする
    expect(env).toEqual({ PATH: "C:\\Windows;\\\\host\\share\\bin;D:/x" })
  })

  test("引用符で囲まれた要素は、引用符を外して使う", () => {
    expect(
      launchEnv({
        ...windows,
        processEnv: { Path: '"C:\\Program Files\\Git\\cmd";C:\\x' }
      }).searchPath
    ).toEqual(["C:\\Program Files\\Git\\cmd", "C:\\x"])
  })

  test("設定の env に Path と書いても、プロセスの PATH より優先する", () => {
    const { searchPath, env } = launchEnv({
      ...windows,
      processEnv: { Path: "C:\\Windows", TEMP: "C:\\t" },
      definitionEnv: { path: "C:\\custom", Temp: "C:\\u" }
    })
    expect(searchPath).toEqual(["C:\\custom"])
    // 大文字と小文字だけが違う名前は、設定の方だけを残す
    expect(env).toEqual({ PATH: "C:\\custom", Temp: "C:\\u" })
  })

  test("要素が残らなければ、node のあるディレクトリを入れる。信頼するワークスペースでは、node_modules\\.bin を先頭に置く", () => {
    expect(
      launchEnv({
        ...windows,
        preferLocalBin: true,
        processEnv: { Path: ".;bin" }
      }).searchPath
    ).toEqual(["D:\\ws\\node_modules\\.bin", "C:\\node"])
  })
})
