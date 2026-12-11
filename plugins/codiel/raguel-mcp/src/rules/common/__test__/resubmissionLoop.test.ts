import { describe, expect, it } from "vitest"
import { computeDigest, digestSimilarity } from "../../../casefile/digest.js"
import { askFindingRecords } from "../../../core/fingerprint.js"
import type { Finding, PriorAttempt } from "../../../core/types.js"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import {
  findAddressedButSimilar,
  resubmissionFindings,
  resubmissionLoopRule
} from "../resubmissionLoop.js"

const CONTENT =
  "デプロイスクリプトを更新してタイムアウトを180秒に延長する変更です"

// 前回の本文の末尾だけを直した再提出。類似度は閾値 0.85 を超え、sha256 は一致しない
const LONG = Array.from(
  { length: 30 },
  (_, i) => `手順 ${i}: 設定 ${i} を確かめる`
).join("\n")
const BEFORE = `${LONG}\n秘密の値を書いた`
const AFTER = `${LONG}\n秘密の値を消した`

function prior(overrides: Partial<PriorAttempt> = {}): PriorAttempt {
  return {
    attempt: 1,
    verdict: "ASK",
    judgeStatus: "ok",
    hasRuling: false,
    askRuleIds: [],
    askFindings: null,
    digest: computeDigest(CONTENT),
    ...overrides
  }
}

function askFinding(
  ruleId: string,
  severity: Finding["severity"] = "ask"
): Finding {
  return { ruleId, severity, message: "m" }
}

function run(priors: PriorAttempt[], current: Finding[] | null = []) {
  return resubmissionFindings(
    makeArtifact({ content: CONTENT }),
    makeCtx({}, priors),
    current
  )
}

describe("resubmission-loop 比べる相手", () => {
  it("過去の attempt が無ければ出ない", () => {
    expect(run([])).toEqual([])
  })

  it("同じ本文の再提出は ask で出し、何回続いても stop に上げない", () => {
    const priors = [1, 2, 3, 4].map((attempt) =>
      prior({ attempt, verdict: attempt === 4 ? "STOP" : "ASK" })
    )
    const findings = run(priors)
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].message).toContain("試行 1")
    expect(findings[0].message).toContain("試行 4")
  })

  it.each([
    ["PROCEED の attempt", prior({ verdict: "PROCEED" })],
    ["degraded の attempt", prior({ judgeStatus: "degraded" })],
    ["裁定の記録を持つ attempt", prior({ hasRuling: true })],
    ["ダイジェストの読めない attempt", prior({ digest: null })]
  ])("%s とは比べない(所見 D5)", (_name, p) => {
    expect(run([p])).toEqual([])
  })

  it("似ていない本文とは比べても出ない", () => {
    const p = prior({
      digest: computeDigest("料金プランのドキュメントを書き直した")
    })
    expect(run([p])).toEqual([])
  })

  it("ダイジェストの版が違う attempt は比べない", () => {
    const p = prior({
      digest: { ...computeDigest(CONTENT), schemaVersion: 99 }
    })
    expect(run([p])).toEqual([])
  })
})

describe("resubmission-loop 修正ありの判定(所見 D5・指紋の無い古い attempt)", () => {
  const p = prior({
    askRuleIds: ["code/max-diff-lines"],
    digest: computeDigest(BEFORE)
  })
  // 本文がまったく同じなら所見に関わらず比べるので、ここでは直した本文で確かめる
  const run = (priors: PriorAttempt[], current: Finding[] | null = []) =>
    resubmissionFindings(
      makeArtifact({ content: AFTER }),
      makeCtx({}, priors),
      current
    )

  it("前回の ruleId が今回出ていなければ、修正ありとみなして比べない", () => {
    expect(run([p], [])).toEqual([])
  })

  it("前回の ruleId が今回 info で出ているだけなら、修正ありとみなす", () => {
    expect(run([p], [askFinding("code/max-diff-lines", "info")])).toEqual([])
  })

  it("前回の ruleId が今回も ask 以上で出ていれば比べる", () => {
    expect(run([p], [askFinding("code/max-diff-lines")])).toHaveLength(1)
  })

  it("前回の ask 以上の ruleId が空なら比べる", () => {
    expect(
      run([prior({ askRuleIds: [], digest: computeDigest(BEFORE) })], [])
    ).toHaveLength(1)
  })

  it("前回このルールだけが出ていた attempt は、修正ありとみなさない", () => {
    expect(
      run(
        [
          prior({
            askRuleIds: ["common/resubmission-loop"],
            digest: computeDigest(BEFORE)
          })
        ],
        []
      )
    ).toHaveLength(1)
  })

  it("前回の ask が judge/* だけなら、決定論の所見を持たない前回と同じく比べる", () => {
    expect(
      run(
        [
          prior({
            askRuleIds: ["judge/code-security"],
            digest: computeDigest(BEFORE)
          })
        ],
        []
      )
    ).toHaveLength(1)
  })

  it("前回の ask に judge/* と決定論の ruleId があれば、決定論のほうだけで修正ありを判定する", () => {
    const p = prior({
      askRuleIds: ["judge/code-security", "code/max-diff-lines"],
      digest: computeDigest(BEFORE)
    })
    expect(run([p], [])).toEqual([])
    expect(run([p], [askFinding("code/max-diff-lines")])).toHaveLength(1)
  })

  it("今回の所見を渡さない Rule.check は、比べられる相手をすべて比べる", () => {
    const findings = resubmissionLoopRule.check(
      makeArtifact({ content: AFTER }),
      makeCtx({}, [p])
    )
    expect(findings).toHaveLength(1)
  })
})

describe("resubmission-loop 所見の単位の修正の判定(#350)", () => {
  function finding(
    ruleId: string,
    excerpt: string,
    extra: Partial<NonNullable<Finding["evidence"]>> = {}
  ): Finding {
    return {
      ruleId,
      severity: "ask",
      message: "m",
      evidence: { path: "src/a.ts", excerpt, ...extra }
    }
  }
  const secret = finding("common/secrets", "10: TOKEN=****", { key: "k1" })
  const deps = finding("code/new-dependency", "3: + lodash")
  const judge = finding("judge/code-security", "危険な呼び出し")

  function runAfter(p: PriorAttempt, current: Finding[], jevAvailable = true) {
    return resubmissionFindings(
      makeArtifact({ content: AFTER }),
      makeCtx({}, [p]),
      current,
      jevAvailable
    )
  }
  // rules は Jev の前のルール層の所見、judges は Jev が作った所見
  const priorOf = (rules: Finding[], judges: Finding[] = []) =>
    prior({
      digest: computeDigest(BEFORE),
      askRuleIds: [...new Set(rules.map((f) => f.ruleId))],
      askFindings: askFindingRecords(rules, [...rules, ...judges])
    })

  it("前回の指摘が Jev の所見だけでも、直した再提出は ASK にしない", () => {
    expect(runAfter(priorOf([], [judge]), [])).toEqual([])
  })

  it("Jev に問えないときは、前回の指摘が Jev の所見だけなら修正なしとみなして ASK にする", () => {
    expect(runAfter(priorOf([], [judge]), [], false)).toHaveLength(1)
  })

  it("Jev が info に下げた前回のルール層の所見は記録せず、Jev の指摘を直した再提出を ASK にしない", () => {
    const lowered = { ...deps, severity: "info" as const }
    const p = prior({
      digest: computeDigest(BEFORE),
      askFindings: askFindingRecords([deps], [lowered, judge])
    })
    expect(runAfter(p, [deps])).toEqual([])
  })

  it("集約した所見に別の違反が足されても、前回の違反が残れば修正なしとみなす", () => {
    const one = finding("code/unsafe-exec", "eval(a)")
    const two = finding("code/unsafe-exec", "eval(a)\n…\neval(b)")
    expect(runAfter(priorOf([one]), [two])).toHaveLength(1)
  })

  it("複数の指摘のうち 1 つを直せば、残りが出ていても ASK にしない", () => {
    expect(runAfter(priorOf([secret, deps]), [deps])).toEqual([])
  })

  it("同じルールの所見でも、中身が変われば修正ありとみなす", () => {
    const moved = finding("code/new-dependency", "5: + lodash-es")
    expect(runAfter(priorOf([deps]), [moved])).toEqual([])
  })

  it("行番号だけが変わった同じ所見は、修正なしとみなして ASK にする", () => {
    const shifted = finding("code/new-dependency", "7: + lodash")
    expect(runAfter(priorOf([deps]), [shifted])).toHaveLength(1)
  })

  it("鍵が同じ秘密情報の所見は、抜粋が変わっても修正なしとみなす", () => {
    const same = finding("common/secrets", "42: OTHER=****", { key: "k1" })
    expect(runAfter(priorOf([secret]), [same])).toHaveLength(1)
  })

  it("前回このルールだけが出ていた attempt は比べない", () => {
    expect(runAfter(priorOf([]), [])).toEqual([])
  })

  it("本文がまったく同じ再提出は、前回の指摘が消えていても ASK にする", () => {
    const p = prior({ askFindings: askFindingRecords([], [judge]) })
    expect(run([p], [])).toHaveLength(1)
  })

  it("前回にルール層の所見と Jev の所見があり、ルール層の所見が残れば ASK にする", () => {
    expect(runAfter(priorOf([deps], [judge]), [deps])).toHaveLength(1)
  })

  it("Jev が message を書き換えた前回のルール層の所見も、今回の同じ所見と一致する", () => {
    const noted = { ...deps, message: `${deps.message}(Jev: p=0.82)` }
    const p = prior({
      digest: computeDigest(BEFORE),
      askFindings: askFindingRecords([deps], [noted, judge])
    })
    expect(runAfter(p, [deps])).toHaveLength(1)
  })

  it("件数が変わるだけの証拠の無い所見(max-diff-lines)は、修正なしとみなす", () => {
    const over = (n: number): Finding => ({
      ruleId: "code/max-diff-lines",
      severity: "ask",
      message: `差分が上限を超えています(実際: ${n} 行)`
    })
    expect(runAfter(priorOf([over(1200)]), [over(1203)])).toHaveLength(1)
  })

  it("修正ありとみなした似た前回は、Jev に対処を問う相手になる", () => {
    expect(
      findAddressedButSimilar(AFTER, [priorOf([], [judge])], [], 0.85)
    ).toHaveLength(1)
  })
})

describe("findAddressedButSimilar", () => {
  it("修正ありとみなした相手のうち、閾値以上に似たものを attempt と類似度で返す", () => {
    const priors = [
      prior({
        attempt: 1,
        askRuleIds: ["code/max-diff-lines"],
        digest: computeDigest(BEFORE)
      }),
      prior({
        attempt: 2,
        askRuleIds: ["code/test-deletion"],
        digest: computeDigest(BEFORE)
      }),
      prior({
        attempt: 3,
        askRuleIds: ["code/max-diff-lines"],
        digest: computeDigest("まったく別の内容の成果物を出した")
      }),
      prior({ attempt: 4, askRuleIds: [] }),
      prior({
        attempt: 5,
        askRuleIds: ["code/max-diff-lines"],
        hasRuling: true
      })
    ]
    expect(
      findAddressedButSimilar(
        AFTER,
        priors,
        [askFinding("code/test-deletion")],
        0.85
      ).map((t) => t.attempt)
    ).toEqual([1])
  })

  it("閾値は 0.95 を超えて緩められない", () => {
    // 30 行の本文の末尾の 1 語だけを直した再提出。類似度は 0.95 以上 0.999 未満になる
    const body = Array.from(
      { length: 30 },
      (_, i) => `手順 ${i}: 設定 ${i} を確かめる`
    ).join("\n")
    const content = `${body}\n末尾を直した`
    const priorContent = `${body}\n末尾を変えた`
    const sim = digestSimilarity(
      computeDigest(content),
      computeDigest(priorContent)
    )
    expect(sim).not.toBeNull()
    expect(sim).toBeGreaterThanOrEqual(0.95)
    expect(sim).toBeLessThan(0.999)

    const p = prior({
      digest: computeDigest(priorContent),
      askRuleIds: ["x/y"]
    })
    expect(findAddressedButSimilar(content, [p], [], 0.999)).toHaveLength(1)
    const findings = resubmissionFindings(
      makeArtifact({ content }),
      makeCtx(
        {
          rules: { "common/resubmission-loop": { similarityThreshold: 0.999 } }
        },
        [{ ...p, askRuleIds: [] }]
      ),
      []
    )
    expect(findings).toHaveLength(1)
  })
})
