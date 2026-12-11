import { describe, expect, it } from "vitest"
import { applySuppressions } from "../../casefile/suppressions.js"
import { askFingerprints } from "../../core/fingerprint.js"
import type { Finding } from "../../core/types.js"
import { fileDiff } from "../code/__test__/helpers/diff.js"
import { runRules } from "../registry.js"
import { makeArtifact, makeCtx } from "../testHelpers.js"

// unsafe-exec は eval( の行ごとに所見を出し、同じファイルの所見は 1 件に集約される
// (このテストの eval は判定にかける文字列で、実行しない)
function fingerprintsOf(lines: string[]): string[] {
  const findings = runRules(
    makeArtifact({ content: fileDiff("src/a.ts", lines) }),
    makeCtx()
  ).filter((f: Finding) => f.ruleId === "code/unsafe-exec")
  return askFingerprints(findings)
}

const missing = (prior: string[], current: string[]) =>
  prior.filter((fp) => !current.includes(fp))

describe("所見の指紋は、集約の窓と抜粋の切り詰めに左右されない(#383)", () => {
  it("集約した所見の先頭に違反を足しても、前の違反の指紋はすべて残る", () => {
    const prior = fingerprintsOf(["eval(a)", "eval(b)", "eval(c)"])
    const current = fingerprintsOf(["eval(n)", "eval(a)", "eval(b)", "eval(c)"])
    expect(prior).toHaveLength(3)
    expect(missing(prior, current)).toEqual([])
  })

  it("窓の外(4 件目以降)の違反も指紋を持つ", () => {
    const fps = fingerprintsOf([
      "eval(a)",
      "eval(b)",
      "eval(c)",
      "eval(d)",
      "eval(e)"
    ])
    expect(fps).toHaveLength(5)
  })

  it("同じ抜粋が 2 か所あるとき、片方を直すと指紋が 1 つ消える", () => {
    const prior = fingerprintsOf(["eval(a)", "eval(a)"])
    const current = fingerprintsOf(["eval(a)"])
    expect(prior).toHaveLength(2)
    expect(missing(prior, current)).toHaveLength(1)
  })

  it("先頭の 300 文字が同じで後ろが違う長い行は、別の指紋になる", () => {
    const head = `eval(${"x".repeat(400)}`
    const a = fingerprintsOf([`${head}a)`])
    const b = fingerprintsOf([`${head}b)`])
    expect(a).toHaveLength(1)
    expect(a).not.toEqual(b)
  })

  it("行の位置が変わっても、同じ違反は同じ指紋になる", () => {
    const prior = fingerprintsOf(["eval(a)"])
    const current = fingerprintsOf(["const x = 1", "const y = 2", "eval(a)"])
    expect(missing(prior, current)).toEqual([])
  })
})

describe("指紋に秘密の値が入らない・抑止の件数(#390 のレビュー)", () => {
  function secretsFingerprints(password: string): string[] {
    const findings = runRules(
      makeArtifact({
        content: fileDiff("src/db.ts", [
          `const u = "postgres://admin:${password}@db.internal/x"`
        ])
      }),
      makeCtx()
    ).filter((f: Finding) => f.ruleId === "common/secrets")
    return askFingerprints(findings)
  }

  it("同じ長さの別のパスワードで指紋が同じになる(値ではなく伏せ字から作る)", () => {
    const a = secretsFingerprints("abc123")
    expect(a.length).toBeGreaterThan(0)
    expect(secretsFingerprints("xyz789")).toEqual(a)
  })

  it("1 か所で抑止した違反は、同じ行が 2 か所に増えると下がらない", () => {
    const one = runRules(
      makeArtifact({ content: fileDiff("src/a.ts", ["eval(a)"]) }),
      makeCtx()
    ).filter((f: Finding) => f.ruleId === "code/unsafe-exec")
    const two = runRules(
      makeArtifact({ content: fileDiff("src/a.ts", ["eval(a)", "eval(a)"]) }),
      makeCtx()
    ).filter((f: Finding) => f.ruleId === "code/unsafe-exec")
    const suppressed = new Set(askFingerprints(one))
    expect(applySuppressions(one, suppressed).count).toBe(1)
    expect(applySuppressions(two, suppressed).count).toBe(0)
  })
})
