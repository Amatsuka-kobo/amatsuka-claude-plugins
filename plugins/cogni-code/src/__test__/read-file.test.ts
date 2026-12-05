import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { NotRegularFileError, readRegularFile } from "../read-file.js"
import { RM } from "./helpers/rm.js"

const dirs: string[] = []

afterEach(() => {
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

  test("機器を指すパスは、読まない", async () => {
    // Windows では、どのディレクトリの NUL も、NUL デバイスを指す
    const device =
      process.platform === "win32" ? path.join(mkdir(), "NUL") : "/dev/null"
    await expect(readRegularFile(device)).rejects.toBeInstanceOf(
      NotRegularFileError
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
      await expect(
        readRegularFile(path.join(link, "a.txt"))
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
    expect(typeof canSymlink).toBe("boolean")
  })
})
