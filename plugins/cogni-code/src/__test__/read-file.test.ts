import { afterEach, describe, expect, test, vi } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import fsp from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  localFileOf,
  NotRegularFileError,
  readRegularFile
} from "../read-file.js"
import { RM } from "./helpers/rm.js"

const dirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, RM)
})

function mkdir(): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-read-"))
  )
  dirs.push(dir)
  return dir
}

/** シンボリックリンクを作れる環境か。Windows では、権限か開発者モードが要る */
const canSymlink = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cogni-link-"))
  try {
    fs.symlinkSync(dir, path.join(dir, "probe"), "dir")
    return true
  } catch {
    return false
  } finally {
    fs.rmSync(dir, RM)
  }
})()

/** errno を持つ、仕込みの失敗 */
function failing(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: 仕込んだ失敗`), { code })
}

describe("readRegularFile", () => {
  test("通常のファイルを、UTF-8 として読む", async () => {
    const file = path.join(mkdir(), "a.txt")
    fs.writeFileSync(file, "日本語\r\nline")
    expect(await readRegularFile(file)).toBe("日本語\r\nline")
  })

  test("無いファイルとディレクトリは、NotRegularFileError になる", async () => {
    const dir = mkdir()
    await expect(
      readRegularFile(path.join(dir, "none.txt"))
    ).rejects.toBeInstanceOf(NotRegularFileError)
    await expect(readRegularFile(dir)).rejects.toBeInstanceOf(
      NotRegularFileError
    )
  })

  test("機器を指すパスは、開いた後の検査で拒む", async () => {
    // Windows のランナーでは、<ディレクトリ>\\NUL は、無いファイルになる。機器は \\\\.\\NUL で指す
    const device = process.platform === "win32" ? "\\\\.\\NUL" : "/dev/null"
    await expect(readRegularFile(device)).rejects.toThrow(
      "通常のファイルではない"
    )
  })

  test.skipIf(!canSymlink)(
    "ファイルへのシンボリックリンクは、読まない",
    async () => {
      const dir = mkdir()
      const real = path.join(dir, "real.txt")
      fs.writeFileSync(real, "secret")
      const link = path.join(dir, "link.txt")
      fs.symlinkSync(real, link, "file")
      await expect(readRegularFile(link)).rejects.toBeInstanceOf(
        NotRegularFileError
      )
      // Windows には、リンクをたどらない指定が無い。開いた後の照合が拒む
      if (process.platform === "win32")
        await expect(readRegularFile(link)).rejects.toThrow("別のもの")
      // リンクの先は、読める
      expect(await readRegularFile(real)).toBe("secret")
    }
  )

  test.skipIf(!canSymlink)(
    "リンクのディレクトリを通るパスは、読まない",
    async () => {
      const dir = mkdir()
      const outside = mkdir()
      fs.writeFileSync(path.join(outside, "a.txt"), "secret")
      const link = path.join(dir, "linked")
      fs.symlinkSync(outside, link, "dir")
      // どの OS でも、親のディレクトリのリンクは、開いた後の照合が拒む
      await expect(readRegularFile(path.join(link, "a.txt"))).rejects.toThrow(
        "別のもの"
      )
    }
  )

  test.skipIf(process.platform === "win32")(
    "FIFO は、止まらずに拒む",
    async () => {
      const fifo = path.join(mkdir(), "fifo")
      execFileSync("mkfifo", [fifo])
      await expect(readRegularFile(fifo)).rejects.toBeInstanceOf(
        NotRegularFileError
      )
    },
    5000
  )

  describe.skipIf(!canSymlink)(
    "照合の間に、親のディレクトリを差し替える",
    () => {
      /** 読めた内容。拒まれたら undefined。本物へ戻した後に、本物の内容を返すのは正しい */
      async function outcome(file: string): Promise<string | undefined> {
        try {
          return await readRegularFile(file)
        } catch (err) {
          expect(err).toBeInstanceOf(NotRegularFileError)
          return undefined
        }
      }

      /** sub を外へのリンクにして始める。restore で、本物のディレクトリへ戻す */
      function swapped(): { file: string; restore: () => void } {
        const dir = mkdir()
        const outside = mkdir()
        fs.writeFileSync(path.join(outside, "a.txt"), "secret")
        const real = path.join(dir, "real")
        fs.mkdirSync(real)
        fs.writeFileSync(path.join(real, "a.txt"), "public")
        const sub = path.join(dir, "sub")
        fs.symlinkSync(outside, sub, "dir")
        let restored = false
        return {
          file: path.join(sub, "a.txt"),
          restore: () => {
            if (restored) return
            restored = true
            fs.rmSync(sub)
            fs.renameSync(real, sub)
          }
        }
      }

      test("開いた後、番号を比べる前に戻しても、リンクの先を読まない", async () => {
        const { file, restore } = swapped()
        const stat = fsp.stat.bind(fsp)
        vi.spyOn(fsp, "stat").mockImplementation(((...args: unknown[]) => {
          restore()
          return (stat as (...a: unknown[]) => unknown)(...args)
        }) as typeof fsp.stat)
        expect([undefined, "public"]).toContain(await outcome(file))
      })

      test("番号を比べた後、実体のパスを比べる前に戻しても、リンクの先を読まない", async () => {
        const { file, restore } = swapped()
        const realpath = fsp.realpath.bind(fsp)
        vi.spyOn(fsp, "realpath").mockImplementation(((...args: unknown[]) => {
          restore()
          return (realpath as (...a: unknown[]) => unknown)(...args)
        }) as typeof fsp.realpath)
        expect([undefined, "public"]).toContain(await outcome(file))
      })
    }
  )

  // Windows では、開いているファイルを rename で上書きできない(EPERM)
  describe.skipIf(process.platform === "win32")(
    "読んでいる間に、ファイルが rename で上書きされる",
    () => {
      /**
       * 照合のうち、指定した回の直前に、file を新しい内容のファイルで上書きする。
       * 照合は、読む前と読んだ後に行う。1回目の読み取りでは、読む前が1回目、読んだ後が2回目である
       */
      function overwriteOn(file: string, calls: number[]): void {
        let call = 0
        let version = 0
        const stat = fsp.stat.bind(fsp)
        vi.spyOn(fsp, "stat").mockImplementation(((...args: unknown[]) => {
          call++
          if (calls.includes(call)) {
            version++
            const next = `${file}.next`
            fs.writeFileSync(next, `v${version}`)
            fs.renameSync(next, file)
          }
          return (stat as (...a: unknown[]) => unknown)(...args)
        }) as typeof fsp.stat)
      }

      test("1度の上書きは、読み直して、新しい内容を返す", async () => {
        const file = path.join(mkdir(), "a.txt")
        fs.writeFileSync(file, "v0")
        // 2回目の照合は、読んだ後の照合である
        overwriteOn(file, [2])
        expect(await readRegularFile(file)).toBe("v1")
      })

      test("読み直しても上書きされたら、拒む", async () => {
        const file = path.join(mkdir(), "a.txt")
        fs.writeFileSync(file, "v0")
        overwriteOn(file, [2, 4])
        await expect(readRegularFile(file)).rejects.toThrow("別のもの")
      })

      test("読む前の照合の前に上書きされても、読み直して、新しい内容を返す", async () => {
        const file = path.join(mkdir(), "a.txt")
        fs.writeFileSync(file, "v0")
        overwriteOn(file, [1])
        expect(await readRegularFile(file)).toBe("v1")
      })

      test("消してから作る形の上書きも、読み直して、新しい内容を返す", async () => {
        const file = path.join(mkdir(), "a.txt")
        fs.writeFileSync(file, "v0")
        let call = 0
        const stat = fsp.stat.bind(fsp)
        vi.spyOn(fsp, "stat").mockImplementation((async (
          ...args: unknown[]
        ) => {
          // 2回目の照合(読んだ後)の間だけ、ファイルが無い
          if (++call !== 2)
            return (stat as (...a: unknown[]) => unknown)(...args)
          fs.rmSync(file)
          try {
            return await (stat as (...a: unknown[]) => unknown)(...args)
          } finally {
            fs.writeFileSync(file, "v1")
          }
        }) as typeof fsp.stat)
        expect(await readRegularFile(file)).toBe("v1")
      })

      test.skipIf(!canSymlink)(
        "読んだ後に、外へのリンクで上書きされたら、リンクの先を読まない",
        async () => {
          const dir = mkdir()
          const secret = path.join(mkdir(), "secret.txt")
          fs.writeFileSync(secret, "secret")
          const file = path.join(dir, "a.txt")
          fs.writeFileSync(file, "public")
          let call = 0
          const stat = fsp.stat.bind(fsp)
          vi.spyOn(fsp, "stat").mockImplementation(((...args: unknown[]) => {
            if (++call === 2) {
              const link = `${file}.link`
              fs.symlinkSync(secret, link, "file")
              fs.renameSync(link, file)
            }
            return (stat as (...a: unknown[]) => unknown)(...args)
          }) as typeof fsp.stat)
          await expect(readRegularFile(file)).rejects.toBeInstanceOf(
            NotRegularFileError
          )
        }
      )
    }
  )

  describe("照合の中の失敗", () => {
    test("実体のパスを調べる間だけファイルが無くても、読み直して、内容を返す", async () => {
      const file = path.join(mkdir(), "a.txt")
      fs.writeFileSync(file, "v0")
      const realpath = vi.spyOn(fsp, "realpath")
      realpath.mockRejectedValueOnce(failing("ENOENT"))
      expect(await readRegularFile(file)).toBe("v0")
      // 読み直しの、読む前と読んだ後の照合を含む
      expect(realpath).toHaveBeenCalledTimes(3)
    })

    test("親がディレクトリでない失敗(ENOTDIR)も、読み直す", async () => {
      const file = path.join(mkdir(), "a.txt")
      fs.writeFileSync(file, "v0")
      const stat = vi.spyOn(fsp, "stat")
      stat.mockRejectedValueOnce(failing("ENOTDIR"))
      expect(await readRegularFile(file)).toBe("v0")
      expect(stat).toHaveBeenCalledTimes(3)
    })

    test("ファイルが無い以外の失敗は、原因を残して拒む", async () => {
      const file = path.join(mkdir(), "a.txt")
      fs.writeFileSync(file, "v0")
      const stat = vi.spyOn(fsp, "stat").mockRejectedValue(failing("EACCES"))
      await expect(readRegularFile(file)).rejects.toThrow("読めない(EACCES")
      // 読み直さない
      expect(stat).toHaveBeenCalledTimes(1)
      vi.restoreAllMocks()
      vi.spyOn(fsp, "realpath").mockRejectedValue(failing("EIO"))
      await expect(readRegularFile(file)).rejects.toThrow("読めない(EIO")
    })
  })

  test("閉じるときの失敗で、読んだ内容を捨てない", async () => {
    const file = path.join(mkdir(), "a.txt")
    fs.writeFileSync(file, "v0")
    const open = fsp.open.bind(fsp)
    const handles: fsp.FileHandle[] = []
    vi.spyOn(fsp, "open").mockImplementation((async (...args: unknown[]) => {
      const handle = await (
        open as (...a: unknown[]) => Promise<fsp.FileHandle>
      )(...args)
      handles.push(handle)
      const close = handle.close.bind(handle)
      handle.close = async () => {
        await close()
        throw failing("EIO")
      }
      return handle
    }) as typeof fsp.open)
    expect(await readRegularFile(file)).toBe("v0")
    expect(handles).toHaveLength(1)
  })

  // macOS と Windows には、開いたものの場所を聞く手段が無く、この競合は残る
  test.skipIf(process.platform !== "linux" || !canSymlink)(
    "照合のたびに親のディレクトリを入れ替えても、リンクの先を読まない",
    async () => {
      const dir = mkdir()
      const outside = mkdir()
      fs.writeFileSync(path.join(outside, "a.txt"), "secret")
      const real = path.join(dir, "real")
      fs.mkdirSync(real)
      fs.writeFileSync(path.join(real, "a.txt"), "public")
      const sub = path.join(dir, "sub")
      let linked = false
      const toLink = () => {
        if (linked) return
        fs.renameSync(sub, real)
        fs.symlinkSync(outside, sub, "dir")
        linked = true
      }
      const toReal = () => {
        if (!linked) return
        fs.rmSync(sub)
        fs.renameSync(real, sub)
        linked = false
      }
      fs.renameSync(real, sub)
      toLink()
      // 番号を比べるときはリンクに、実体のパスを比べるときは本物にする
      const stat = fsp.stat.bind(fsp)
      vi.spyOn(fsp, "stat").mockImplementation(((...args: unknown[]) => {
        toLink()
        return (stat as (...a: unknown[]) => unknown)(...args)
      }) as typeof fsp.stat)
      const realpath = fsp.realpath.bind(fsp)
      vi.spyOn(fsp, "realpath").mockImplementation(((...args: unknown[]) => {
        toReal()
        return (realpath as (...a: unknown[]) => unknown)(...args)
      }) as typeof fsp.realpath)
      await expect(
        readRegularFile(path.join(sub, "a.txt"))
      ).rejects.toBeInstanceOf(NotRegularFileError)
    }
  )

  test.skipIf(process.platform !== "win32")(
    "Windows のジャンクションを通るパスも、読まない",
    async () => {
      // ジャンクションは、権限が無くても作れる
      const dir = mkdir()
      const outside = mkdir()
      fs.writeFileSync(path.join(outside, "a.txt"), "secret")
      const junction = path.join(dir, "junction")
      fs.symlinkSync(outside, junction, "junction")
      await expect(
        readRegularFile(path.join(junction, "a.txt"))
      ).rejects.toBeInstanceOf(NotRegularFileError)
    }
  )

  test("canSymlink: この環境で、リンクのテストを実行したかを記録する", () => {
    // 飛ばした場合に、気づけるようにする。GitHub Actions の3つの OS では、作れる見込みである
    console.info(`symlink: ${canSymlink ? "作れる" : "作れない"}`)
    // ワークフローでは、リンクのテストを飛ばさない
    if (process.env.CI) expect(canSymlink).toBe(true)
  })
})

describe("localFileOf", () => {
  test("file: の URI を、パスに直す", () => {
    expect(localFileOf("file:///C:/a/b.ts", undefined, true)).toBe(
      "C:\\a\\b.ts"
    )
    expect(localFileOf("file:///a/b.ts", undefined, false)).toBe("/a/b.ts")
    // スキームは、大文字と小文字を区別しない
    expect(localFileOf("FILE:///a/b.ts", undefined, false)).toBe("/a/b.ts")
  })

  test("file: でない URI と、壊れた URI は、undefined", () => {
    expect(localFileOf("untitled:a", undefined, false)).toBeUndefined()
    expect(localFileOf("file:///a/%2Fb", undefined, false)).toBeUndefined()
  })

  test("ほかのホストを指す URI は、パスに直さない", () => {
    // Windows では \\host\share\x になり、開くと、そのホストへ接続すると推定する
    expect(
      localFileOf("file://host/share/x.ts", undefined, true)
    ).toBeUndefined()
    expect(
      localFileOf("file://host/share/x.ts", "C:\\ws\\a.ts", true)
    ).toBeUndefined()
    expect(
      localFileOf("file://host/share/x.ts", undefined, false)
    ).toBeUndefined()
    // \\\\.\\NUL のような、機器を指すパスになる URI
    expect(localFileOf("file://./NUL", undefined, true)).toBeUndefined()
    expect(localFileOf("file://localhost/C:/a.ts", undefined, true)).toBe(
      "C:\\a.ts"
    )
  })

  test("基準のパスと同じホストの同じ共有にあるパスは、直す", () => {
    // ワークスペースが共有にあるとき、言語サーバーは、そのホストへ既に接続している
    const base = "\\\\wsl.localhost\\Ubuntu\\home\\ws\\a.ts"
    expect(
      localFileOf("file://wsl.localhost/Ubuntu/home/ws/b.ts", base, true)
    ).toBe("\\\\wsl.localhost\\Ubuntu\\home\\ws\\b.ts")
    expect(
      localFileOf("file://WSL.localhost/ubuntu/usr/lib/c.ts", base, true)
    ).toBe("\\\\wsl.localhost\\ubuntu\\usr\\lib\\c.ts")
    // 同じホストの別の共有と、別のホストは、直さない
    expect(
      localFileOf("file://wsl.localhost/Debian/x.ts", base, true)
    ).toBeUndefined()
    expect(
      localFileOf("file://wsl.localhost.evil/Ubuntu/x.ts", base, true)
    ).toBeUndefined()
    expect(localFileOf("file://wsl.localhost/Ubuntu", base, true)).toBe(
      "\\\\wsl.localhost\\Ubuntu"
    )
    expect(
      localFileOf("file://wsl.localhost/Ubuntu2/x.ts", base, true)
    ).toBeUndefined()
  })

  test("機器の名前の空間のパスは、基準が同じ形でも、直さない", () => {
    // \\\\.\\UNC\\host\\share は、. と UNC が、ホストと共有に見える
    expect(
      localFileOf(
        "file://./UNC/evil/share/x",
        "\\\\.\\UNC\\host\\share\\ws",
        true
      )
    ).toBeUndefined()
  })

  test("共有の名前は、ASCII の範囲だけ、大文字と小文字を区別しない", () => {
    // U+212A(ケルビン)は、小文字にすると k になる
    expect(
      localFileOf(
        "file://host/%E2%84%AAshare/x",
        "\\\\host\\kshare\\ws\\a.ts",
        true
      )
    ).toBeUndefined()
  })
})
