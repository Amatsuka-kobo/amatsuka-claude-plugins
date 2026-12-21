// keepNames を付けずにビルドしても、SDK が new.target.name で決める例外の名前が保たれることを、
// ビルドした scripts/ の出力を読んで確かめる。取り決めは設計書 2026-12-16-js-runtime-switching-design.md の9を参照。

import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import { PLUGIN_ROOT } from "../hooks/__test__/helpers/hook"

const text = fs.readFileSync(`${PLUGIN_ROOT}/scripts/pick-delegate.mjs`, "utf8")

describe("ビルドした pick-delegate.mjs", () => {
  it("SDK は例外の名前を new.target.name で決める", () => {
    expect(text).toContain("this.name = new.target.name")
  })

  it("SDK の例外クラスは宣言した名前のまま出力される(Foo2 のような改名が無い)", () => {
    for (const name of ["TypeSafeError", "APIError", "BadRequestError"]) {
      expect(text).toMatch(new RegExp(`\\bvar ${name} = class\\b`))
    }
    expect(text).not.toMatch(/\bvar \w+2 = class\b/)
  })
})
