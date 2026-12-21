// keepNames なしの Bun.build で、errorClass に出るクラス名が改名されていないことを、ビルドした出力で確かめる。
// 取り決めは harness-docs/design/2026-12-16-js-runtime-switching-design.md の9を参照。

import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const dist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../dist/server.mjs"
)
const text = readFileSync(dist, "utf8")

describe("dist/server.mjs のクラス名", () => {
  it.each([
    "APIError",
    "AuthenticationError",
    "BadRequestError",
    "UnprocessableEntityError",
    "InternalServerError",
    "RateLimitError",
    "PlaywrightMissingError",
    "BrowserLaunchError",
    "InitialBudgetExceeded",
    "SpecError"
  ])("%s が元の名前で残る", (name) => {
    // 失敗時に 1MB の出力を表示しないよう、真偽で比べる
    expect(
      new RegExp(`\\b(var ${name} = class|class ${name})\\b`).test(text)
    ).toBe(true)
  })

  it("改名された Foo2 形のクラスが無い", () => {
    expect(
      /\b(?:class [A-Za-z_$]\w*\d\b|var [A-Za-z_$]\w*\d = class\b)/.test(text)
    ).toBe(false)
  })
})
