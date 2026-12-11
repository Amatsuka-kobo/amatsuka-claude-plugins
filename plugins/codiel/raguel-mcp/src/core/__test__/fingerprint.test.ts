import { describe, expect, it } from "vitest"
import {
  askFindingRecords,
  askFingerprints,
  findingFingerprint,
  parseAskFindingRecords
} from "../fingerprint.js"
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

describe("findingFingerprint の鍵の選び方", () => {
  it("証拠の無い所見は message に依らず、ルール ID とパスで決まる", () => {
    const a: Finding = {
      ruleId: "code/max-diff-lines",
      severity: "ask",
      message: "1200 行"
    }
    const b: Finding = { ...a, message: "1203 行" }
    expect(findingFingerprint(a)).toBe(findingFingerprint(b))
  })

  it("行番号の付かない行が混じる抜粋は、行頭の数字を外さない", () => {
    const a: Finding = {
      ...base,
      evidence: { path: "p", excerpt: "8080: web\nports:" }
    }
    const b: Finding = {
      ...base,
      evidence: { path: "p", excerpt: "9090: web\nports:" }
    }
    expect(findingFingerprint(a)).not.toBe(findingFingerprint(b))
  })
})

describe("askFindingRecords", () => {
  const judge: Finding = {
    ruleId: "judge/code-security",
    severity: "ask",
    message: "p=0.9"
  }
  const added: Finding = {
    ruleId: "common/injection-marker",
    severity: "ask",
    message: "Jev"
  }

  it("ルール層の所見を rule、judge/* と Jev が足した ruleId の所見を judge に分ける", () => {
    const records = askFindingRecords([base], [base, judge, added])
    expect(records.map((r) => [r.ruleId, r.origin])).toEqual([
      ["code/new-dependency", "rule"],
      ["judge/code-security", "judge"],
      ["common/injection-marker", "judge"]
    ])
  })

  it("除く ruleId と info を記録しない", () => {
    const own: Finding = {
      ruleId: "common/resubmission-loop",
      severity: "ask",
      message: "r"
    }
    const info: Finding = { ...judge, severity: "info" }
    expect(
      askFindingRecords([own], [own, info], ["common/resubmission-loop"])
    ).toEqual([])
  })
})

describe("parseAskFindingRecords", () => {
  it("配列でなければ null、形の違う要素は外す", () => {
    expect(parseAskFindingRecords(undefined)).toBeNull()
    expect(
      parseAskFindingRecords([
        { ruleId: "a", fingerprint: "f", origin: "rule" },
        { ruleId: "b", fingerprint: "g", origin: "other" },
        "x"
      ])
    ).toEqual([{ ruleId: "a", fingerprint: "f", origin: "rule" }])
  })
})

describe("askFindingRecords の identity", () => {
  it("パスの無い抜粋と、空の抜粋は none にする", () => {
    const noPath: Finding = {
      ruleId: "x/y",
      severity: "ask",
      message: "m",
      evidence: { excerpt: "abc" }
    }
    const empty: Finding = {
      ruleId: "x/y",
      severity: "ask",
      message: "m",
      evidence: { path: "p", excerpt: "  " }
    }
    const keyed: Finding = {
      ruleId: "x/y",
      severity: "ask",
      message: "m",
      evidence: { key: "k" }
    }
    expect(askFindingRecords([noPath], [noPath])[0].identity).toBe("none")
    expect(askFindingRecords([empty], [empty])[0].identity).toBe("none")
    expect(askFindingRecords([keyed], [keyed])[0].identity).toBe("key")
    expect(askFindingRecords([base], [base])[0].identity).toBe("excerpt")
  })
})
