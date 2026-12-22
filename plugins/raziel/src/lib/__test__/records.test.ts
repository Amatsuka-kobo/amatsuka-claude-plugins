import { describe, expect, it } from "bun:test"
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { readJsonl } from "../records.js"

const openFds = (): number => readdirSync("/proc/self/fd").length

describe("readJsonl", () => {
  it.skipIf(!existsSync("/proc/self/fd"))(
    "途中で抜けてもファイルを閉じる",
    async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "raziel-records-"))
      const file = path.join(dir, "a.jsonl")
      // 最初の行で抜けても読み終わらない大きさ(5MB)にする。小さいと終端で自然に閉じ、
      // 閉じ忘れを検出できない。修正前は 200 回で fd が 26 本残った。
      writeFileSync(
        file,
        `${JSON.stringify({ a: "x".repeat(100_000) })}\n`.repeat(50)
      )
      try {
        const before = openFds()
        for (let i = 0; i < 200; i++)
          for await (const _ of readJsonl(file)) break
        expect(openFds() - before).toBeLessThan(10)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  )
})
