import { describe, expect, it } from "vitest"
import { askFingerprints, findingFingerprint } from "../fingerprint.js"
import type { Finding } from "../types.js"

const base: Finding = {
  ruleId: "code/new-dependency",
  severity: "ask",
  message: "新しい依存",
  evidence: { path: "package.json", excerpt: "12: + lodash\n13: }", line: 12 }
}

describe("findingFingerprint", () => {
  it("行番号と位置が変わっても同じ指紋になる", () => {
    const moved: Finding = {
      ...base,
      evidence: {
        path: "package.json",
        excerpt: "40: + lodash\n41: }",
        line: 40
      }
    }
    expect(findingFingerprint(moved)).toBe(findingFingerprint(base))
  })

  it("ルール ID・パス・抜粋のどれかが違えば別の指紋になる", () => {
    const fp = findingFingerprint(base)
    expect(findingFingerprint({ ...base, ruleId: "x/y" })).not.toBe(fp)
    expect(
      findingFingerprint({ ...base, evidence: { ...base.evidence, path: "a" } })
    ).not.toBe(fp)
    expect(
      findingFingerprint({
        ...base,
        evidence: { ...base.evidence, excerpt: "12: + lodash-es" }
      })
    ).not.toBe(fp)
  })

  it("鍵があれば抜粋より鍵を使う", () => {
    const a: Finding = {
      ...base,
      evidence: { path: "p", excerpt: "a", key: "k" }
    }
    const b: Finding = {
      ...base,
      evidence: { path: "p", excerpt: "b", key: "k" }
    }
    expect(findingFingerprint(a)).toBe(findingFingerprint(b))
  })

  it("指紋は sha256 の hex で、抜粋の文字列を含まない", () => {
    expect(findingFingerprint(base)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("askFingerprints", () => {
  it("info と除く ruleId を外し、重複を除く", () => {
    const info: Finding = { ...base, severity: "info", message: "i" }
    const own: Finding = {
      ruleId: "common/resubmission-loop",
      severity: "ask",
      message: "r"
    }
    expect(
      askFingerprints([base, base, info, own], ["common/resubmission-loop"])
    ).toEqual([findingFingerprint(base)])
  })
})
