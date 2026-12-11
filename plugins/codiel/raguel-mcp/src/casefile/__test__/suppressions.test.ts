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
  listSuppressions,
  readSuppressionLog,
  readSuppressions,
  retireSuppressions,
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

describe("記録と読み込み(鎖)", () => {
  const file = (dir: string) => path.join(dir, "suppressions.jsonl")
  const fps = (dir: string, overruled = () => false) =>
    readSuppressions(dir, overruled).fingerprints

  it("書き写した指紋を読み戻せる", () => {
    const dir = tmp()
    expect(
      appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    ).toBe(1)
    expect(fps(dir)).toEqual(new Set(["a/b-fp"]))
    // 最新の裁定が false-positive でなくなった評価の行は使わない
    expect(fps(dir, () => true)).toEqual(new Set())
  })

  it("記録が無ければ空の集合を返し、何も書かない", () => {
    const dir = tmp()
    expect(appendSuppressions(dir, [], "ev-1")).toBe(0)
    expect(fs.existsSync(file(dir))).toBe(false)
    expect(readSuppressions(dir, () => false)).toEqual({
      fingerprints: new Set(),
      tampered: false,
      unsigned: 0
    })
  })

  it("署名の無い行(手で足した行・鎖の形になる前の行)は使わない", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    fs.appendFileSync(
      file(dir),
      `${JSON.stringify({ fingerprint: "x", ruling: "false-positive", ruleId: "a/b", evaluationId: "ev-2", at: "t" })}\n`
    )
    const r = readSuppressions(dir, () => false)
    expect(r.fingerprints).toEqual(new Set(["a/b-fp"]))
    expect(r.unsigned).toBe(1)
    expect(r.tampered).toBe(false)
  })

  it.each([
    ["行の書き換え", (t: string) => t.replace('"a/b-fp"', '"a/b-fq"')],
    ["行の削除", (t: string) => t.split("\n").slice(1).join("\n")],
    [
      "行の差し込み",
      (t: string) => {
        const [first, ...rest] = t.split("\n")
        const forged = JSON.parse(first)
        forged.fingerprint = "forged"
        return [first, JSON.stringify(forged), ...rest].join("\n")
      }
    ],
    ["壊れた行", (t: string) => `${t}{壊れた行\n`]
  ])("%sで鎖が切れたら、抑止を 1 件も使わない", (_name, edit) => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    appendSuppressions(dir, [record("c/d", "rule", "excerpt")], "ev-2")
    fs.writeFileSync(file(dir), edit(fs.readFileSync(file(dir), "utf-8")))
    const r = readSuppressions(dir, () => false)
    expect(r.tampered).toBe(true)
    expect(r.fingerprints).toEqual(new Set())
  })

  it("取り消しの行を足すと、その抑止を使わず、一覧では取り消し済みになる", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    appendSuppressions(dir, [record("c/d", "rule", "excerpt")], "ev-2")
    expect(
      retireSuppressions(dir, { evaluationId: "ev-1" }, "誤った裁定")
    ).toBe(1)
    expect(fps(dir)).toEqual(new Set(["c/d-fp"]))
    expect(listSuppressions(dir, false).map((s) => s.fingerprint)).toEqual([
      "c/d-fp"
    ])
    expect(
      listSuppressions(dir, true).find((s) => s.fingerprint === "a/b-fp")
        ?.retiredAt
    ).not.toBeNull()
    expect(readSuppressionLog(dir).tampered).toBe(false)
    // 取り消す対象が無ければ何も足さない
    expect(retireSuppressions(dir, { fingerprint: "none" }, "x")).toBe(0)
  })

  it("取り消した後に同じ評価を裁定し直すと、また抑止する", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    retireSuppressions(dir, { fingerprint: "a/b-fp" }, "誤った裁定")
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-3")
    expect(fps(dir)).toEqual(new Set(["a/b-fp"]))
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
