import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  askFindingRecords,
  findingFingerprint
} from "../../core/fingerprint.js"
import type { AskFindingRecord, Finding } from "../../core/types.js"
import {
  appendSuppressions,
  applySuppressions,
  readSuppressions,
  SUPPRESSED_PREFIX,
  suppressibleRecords
} from "../suppressions.js"

const dirs: string[] = []
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "raguel-supp-"))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

function finding(
  ruleId: string,
  evidence?: Finding["evidence"],
  severity: Finding["severity"] = "ask"
): Finding {
  return { ruleId, severity, message: "m", ...(evidence && { evidence }) }
}

const record = (
  ruleId: string,
  origin: AskFindingRecord["origin"],
  identity: AskFindingRecord["identity"]
): AskFindingRecord => ({
  ruleId,
  fingerprint: `${ruleId}-fp`,
  origin,
  identity
})

describe("suppressibleRecords", () => {
  it("ルール層の、鍵か抜粋を持つ所見だけを抑止に使う", () => {
    const kept = suppressibleRecords([
      record("code/new-dependency", "rule", "excerpt"),
      record("common/secrets", "rule", "key"),
      record("common/secrets", "rule", "excerpt"),
      record("code/max-diff-lines", "rule", "none"),
      record("judge/code-security", "judge", "none"),
      record("casefile/tampered", "rule", "excerpt"),
      record("code/unsafe-exec", "rule", undefined)
    ])
    expect(kept.map((r) => r.ruleId)).toEqual([
      "code/new-dependency",
      "common/secrets"
    ])
  })
})

describe("記録と読み込み", () => {
  it("書き写した指紋を読み戻せ、壊れた行は飛ばす", () => {
    const dir = tmp()
    expect(
      appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    ).toBe(1)
    fs.appendFileSync(path.join(dir, "suppressions.jsonl"), "{壊れた行\n")
    expect(readSuppressions(dir, () => false)).toEqual(new Set(["a/b-fp"]))
    // 最新の裁定が false-positive でなくなった評価の行は使わない
    expect(readSuppressions(dir, () => true)).toEqual(new Set())
    // ruling の無い行(手で足した行など)は使わない
    fs.appendFileSync(
      path.join(dir, "suppressions.jsonl"),
      `${JSON.stringify({ fingerprint: "x", ruleId: "a/b", evaluationId: "ev-2", at: "t" })}\n`
    )
    expect(readSuppressions(dir, () => false)).toEqual(new Set(["a/b-fp"]))
  })

  it("記録が無ければ空の集合を返し、何も書かない", () => {
    const dir = tmp()
    expect(appendSuppressions(dir, [], "ev-1")).toBe(0)
    expect(readSuppressions(dir, () => false)).toEqual(new Set())
  })
})

describe("applySuppressions", () => {
  const dep = finding("code/new-dependency", {
    path: "package.json",
    excerpt: "+ lodash"
  })
  const other = finding("code/new-dependency", {
    path: "package.json",
    excerpt: "+ left-pad"
  })

  it("指紋が一致した ask の所見を info に下げ、件数を返す", () => {
    const suppressed = new Set([findingFingerprint(dep)])
    const { findings, count } = applySuppressions([dep, other], suppressed)
    expect(count).toBe(1)
    expect(findings[0]).toMatchObject({ severity: "info" })
    expect(findings[0].message.startsWith(SUPPRESSED_PREFIX)).toBe(true)
    expect(findings[1].severity).toBe("ask")
  })

  it("casefile/tampered は指紋が一致しても下げない", () => {
    const tampered = finding("casefile/tampered", undefined, "stop")
    const { findings } = applySuppressions(
      [tampered],
      new Set([findingFingerprint(tampered)])
    )
    expect(findings[0].severity).toBe("stop")
  })

  it("件数が指紋の数を超える集約した所見は、後から足した違反を含むので下げない", () => {
    const agg = finding("code/unsafe-exec", {
      path: "a.ts",
      excerpt: "eval(a)\n…\neval(b)\n…\neval(c)",
      lines: [1, 2, 3, 4]
    })
    const all = new Set(
      askFindingRecords([agg], [agg]).map((r) => r.fingerprint)
    )
    expect(applySuppressions([agg], all).count).toBe(0)
  })

  it("集約した所見は、区切りごとの指紋がすべて抑止されているときだけ下げる", () => {
    const agg = finding("code/unsafe-exec", {
      path: "a.ts",
      excerpt: "eval(a)\n…\neval(b)"
    })
    const one = askFindingRecords(
      [finding("code/unsafe-exec", { path: "a.ts", excerpt: "eval(a)" })],
      [finding("code/unsafe-exec", { path: "a.ts", excerpt: "eval(a)" })]
    )
    const partial = new Set(one.map((r) => r.fingerprint))
    expect(applySuppressions([agg], partial).count).toBe(0)
    const all = new Set(
      askFindingRecords([agg], [agg]).map((r) => r.fingerprint)
    )
    expect(applySuppressions([agg], all).count).toBe(1)
  })
})
