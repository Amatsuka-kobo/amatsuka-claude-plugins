import { describe, expect, test } from "bun:test"
import {
  findOnPath,
  isBareName,
  pointsIntoWorkspace
} from "../windows-command.js"

describe("isBareName", () => {
  test("区切りもコロンも含まない文字列だけが、名前である", () => {
    expect(isBareName("rust-analyzer")).toBe(true)
    expect(isBareName("rust-analyzer.exe")).toBe(true)
    expect(isBareName("bin\\ra")).toBe(false)
    expect(isBareName("bin/ra")).toBe(false)
    expect(isBareName("C:ra")).toBe(false)
    // ファイルの、別のデータの領域を指す
    expect(isBareName("ab:c")).toBe(false)
  })
})

describe("findOnPath", () => {
  const files = (...paths: string[]) => {
    const set = new Set(paths.map((p) => p.toLowerCase()))
    return (p: string) => set.has(p.toLowerCase())
  }
  const PATH = ["C:\\tools", "C:\\Windows\\System32"]

  test("探す場所の順に、.com と .exe を付けて探す", () => {
    const isFile = files(
      "C:\\Windows\\System32\\ra.exe",
      "C:\\tools\\ra.exe",
      "C:\\tools\\other.com"
    )
    expect(findOnPath("ra", PATH, isFile)).toBe("C:\\tools\\ra.exe")
    expect(findOnPath("other", PATH, isFile)).toBe("C:\\tools\\other.com")
  })

  test("拡張子の付いた名前は、そのままの名前を先に探す", () => {
    const isFile = files("C:\\tools\\ra.exe", "C:\\tools\\ra.exe.exe")
    expect(findOnPath("ra.exe", PATH, isFile)).toBe("C:\\tools\\ra.exe")
    // 拡張子の無い名前は、そのままの名前を探さない。実行できるファイルではない
    expect(findOnPath("ra", PATH, files("C:\\tools\\ra"))).toBeUndefined()
  })

  test("探す場所に無ければ undefined。カレントディレクトリは探さない", () => {
    expect(
      findOnPath("ra", PATH, files("C:\\ws\\ra.exe", "ra.exe", ".\\ra.exe"))
    ).toBeUndefined()
    expect(findOnPath("ra", [], files("ra.exe"))).toBeUndefined()
  })

  test("絶対パスでない探す場所は、使わない", () => {
    const isFile = files("bin\\ra.exe", ".\\ra.exe", "\\tools\\ra.exe")
    expect(
      findOnPath("ra", ["bin", ".", "", "\\tools"], isFile)
    ).toBeUndefined()
  })

  test("名前でない文字列は、探さない", () => {
    const isFile = files(
      "C:\\tools\\..\\evil\\ra.exe",
      "C:\\tools\\sub\\ra.exe"
    )
    expect(findOnPath("..\\evil\\ra", PATH, isFile)).toBeUndefined()
    expect(findOnPath("sub\\ra", PATH, isFile)).toBeUndefined()
  })
})

describe("pointsIntoWorkspace", () => {
  // 言語サーバーのカレントディレクトリは、ワークスペースのルートである。/proc の cwd を通るパスは、絶対パスの形でも、ルートを指す
  test("Linux の /proc の cwd を通るパスは、ワークスペースの中を指す", () => {
    for (const command of [
      "/proc/self/cwd/bin/ra",
      "/proc/thread-self/cwd/bin/ra",
      "/proc/1234/cwd/bin/ra",
      "/proc/self/task/1234/cwd/bin/ra",
      "/proc//self/./cwd/bin/ra",
      "/proc/self/root/proc/self/cwd/bin/ra",
      "/usr/../proc/self/cwd/bin/ra",
      // /proc/<pid>/root は、ファイルシステムのルートへ飛ぶ。その先の .. は、ルートにとどまる。字面で畳むと、見逃す
      "/proc/self/root/../proc/self/cwd/bin/ra",
      "/proc/self/root/../../proc/self/cwd/bin/ra",
      "/proc/self/root/usr/../../proc/1/task/2/root/../proc/self/cwd",
      "/proc/self/task/1/root/../proc/self/cwd",
      "/proc/self/./root/../proc/self/cwd",
      "/../proc/self/cwd/bin/ra",
      // cwd の先の .. は、ワークスペースの親を指す。場所は、カレントディレクトリで決まる
      "/proc/self/cwd/.."
    ])
      expect(pointsIntoWorkspace(command, false), command).toBe(true)
    // root は、ファイルシステムのルートを指す。cwd という名前のファイルは、関係しない
    for (const command of [
      "/proc/self/root/usr/bin/ra",
      "/proc/self/exe",
      "/opt/proc/self/cwd/ra",
      "/proc/cwd/ra",
      "/proc/self/root/../usr/bin/ra",
      "/proc/self/task/1/root/../usr/bin/ra",
      "/proc/self/root/root/proc/self/cwd",
      "/proc/self/fd/cwd",
      "/dev/fd/3",
      "/dev/null",
      // /proc と /dev の外の .. は、字面のとおりに戻る
      "/opt/x/bin/../lib/ra",
      "/home/u/proc/../bin/ra"
    ])
      expect(pointsIntoWorkspace(command, false), command).toBe(false)
  })

  // Linux は、.. を、シンボリックリンクをたどった後の場所から解決する。
  // /dev/fd・/dev/stdin・/proc/net・/proc/thread-self などは、/proc/<pid>/ の下を指す、OS が用意するリンクである。
  // 字面で1つ戻すと、見逃す。/proc と /dev の下の .. は、カレントディレクトリを指し得るものとして扱う
  test("/proc と /dev の下で .. を含むパスは、ワークスペースの中を指し得る", () => {
    for (const command of [
      "/dev/fd/../cwd/ra",
      "/dev/stdin/../../cwd/ra",
      "/proc/net/../cwd/ra",
      "/proc/thread-self/../../cwd/ra",
      "/proc/mounts/../cwd",
      "/proc/self/root/dev/fd/../cwd",
      "/proc/self/../self/cwd",
      "/usr/../dev/fd/../cwd"
    ])
      expect(pointsIntoWorkspace(command, false), command).toBe(true)
  })

  test("Linux と macOS では、/ を含み、/ で始まらないコマンドが当たる", () => {
    expect(pointsIntoWorkspace("bin/ra", false)).toBe(true)
    expect(pointsIntoWorkspace("./ra", false)).toBe(true)
    expect(pointsIntoWorkspace(".venv/bin/pyright-langserver", false)).toBe(
      true
    )
    expect(pointsIntoWorkspace("rust-analyzer", false)).toBe(false)
    expect(pointsIntoWorkspace("/usr/bin/ra", false)).toBe(false)
    // \ は、名前の文字である
    expect(pointsIntoWorkspace("bin\\ra", false)).toBe(false)
  })

  test("Windows では、名前でも、ドライブか共有で始まるパスでもないコマンドが当たる", () => {
    expect(pointsIntoWorkspace("bin\\ra.exe", true)).toBe(true)
    expect(pointsIntoWorkspace("bin/ra.exe", true)).toBe(true)
    expect(pointsIntoWorkspace(".\\ra", true)).toBe(true)
    expect(pointsIntoWorkspace("ab:c", true)).toBe(true)
    // 今のドライブや、ドライブごとの今のディレクトリで、指す先が変わる
    expect(pointsIntoWorkspace("C:ra.exe", true)).toBe(true)
    expect(pointsIntoWorkspace("\\tools\\ra.exe", true)).toBe(true)
    expect(pointsIntoWorkspace("1:\\tools\\ra.exe", true)).toBe(true)
    expect(pointsIntoWorkspace("rust-analyzer", true)).toBe(false)
    expect(pointsIntoWorkspace("C:\\tools\\ra.exe", true)).toBe(false)
    expect(pointsIntoWorkspace("c:/tools/ra.exe", true)).toBe(false)
    expect(pointsIntoWorkspace("\\\\host\\share\\ra.exe", true)).toBe(false)
  })
})
