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
  repairSuppressions,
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
    ).toEqual({ count: 1, tampered: false })
    expect(fps(dir)).toEqual(new Set(["a/b-fp"]))
    // 最新の裁定が false-positive でなくなった評価の行は使わない
    expect(fps(dir, () => true)).toEqual(new Set())
  })

  it("記録が無ければ空の集合を返し、何も書かない", () => {
    const dir = tmp()
    expect(appendSuppressions(dir, [], "ev-1")).toEqual({
      count: 0,
      tampered: false
    })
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
      retireSuppressions(dir, { evaluationId: "ev-1" }, "誤った裁定").count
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
    expect(retireSuppressions(dir, { fingerprint: "none" }, "x").count).toBe(0)
  })

  it("取り消した後に同じ評価を裁定し直すと、また抑止する", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    retireSuppressions(dir, { fingerprint: "a/b-fp" }, "誤った裁定")
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-3")
    expect(fps(dir)).toEqual(new Set(["a/b-fp"]))
  })
})

describe("記録の管理(#393 のレビュー)", () => {
  const file = (dir: string) => path.join(dir, "suppressions.jsonl")

  it("改行で終わらない断片の後ろに足しても、新しい行は断片と繋がらない", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    fs.appendFileSync(file(dir), '{"frag')
    appendSuppressions(dir, [record("c/d", "rule", "excerpt")], "ev-2")
    const lines = fs.readFileSync(file(dir), "utf-8").trim().split("\n")
    expect(lines).toHaveLength(3)
    // 断片は壊れた行なので鎖は切れたまま。作り直せば 2 件が戻る
    expect(readSuppressions(dir, () => false).tampered).toBe(true)
    expect(repairSuppressions(dir, false)).toMatchObject({
      kept: 2,
      adopted: 0,
      dropped: 1,
      breaks: [2]
    })
    expect(readSuppressions(dir, () => false).fingerprints).toEqual(
      new Set(["a/b-fp", "c/d-fp"])
    )
  })

  it("鎖が切れているときの書き込みは tampered を返す", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    fs.appendFileSync(file(dir), "{壊れた行\n")
    expect(
      appendSuppressions(dir, [record("c/d", "rule", "excerpt")], "ev-2")
    ).toEqual({ count: 1, tampered: true })
    expect(
      retireSuppressions(dir, { evaluationId: "ev-1" }, "x").tampered
    ).toBe(true)
  })

  it("同じ評価を 2 回裁定しても、同じ指紋の行を重ねない", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    expect(
      appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1").count
    ).toBe(0)
    expect(listSuppressions(dir, false)).toHaveLength(1)
  })

  it("取り消した指紋が別の評価の裁定で抑止されたままなら stillSuppressed に返す", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-2")
    const r = retireSuppressions(dir, { evaluationId: "ev-1" }, "x")
    expect(r.stillSuppressed).toEqual(["a/b-fp"])
  })

  it("署名の無い行は、作り直しで取り込むと使われる", () => {
    const dir = tmp()
    fs.writeFileSync(
      file(dir),
      `${JSON.stringify({ fingerprint: "old", ruling: "false-positive", ruleId: "a/b", evaluationId: "ev-0", at: "t" })}\n`
    )
    expect(readSuppressions(dir, () => false)).toMatchObject({
      fingerprints: new Set(),
      unsigned: 1
    })
    expect(repairSuppressions(dir, true)).toMatchObject({ adopted: 1 })
    expect(readSuppressions(dir, () => false)).toEqual({
      fingerprints: new Set(["old"]),
      tampered: false,
      unsigned: 0
    })
  })

  it("末尾の取り消しの行を消す改竄は鎖では見つけられない(鍵の無い鎖の限界)", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    retireSuppressions(dir, { evaluationId: "ev-1" }, "x")
    const lines = fs.readFileSync(file(dir), "utf-8").trim().split("\n")
    fs.writeFileSync(file(dir), `${lines[0]}\n`)
    expect(readSuppressions(dir, () => false)).toMatchObject({
      fingerprints: new Set(["a/b-fp"]),
      tampered: false
    })
  })
})

describe("作り直し(#393 の再レビュー)", () => {
  const file = (dir: string) => path.join(dir, "suppressions.jsonl")

  it("元のファイルを残し、切れた行の行番号を返す", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    const before = fs.readFileSync(file(dir), "utf-8")
    fs.writeFileSync(file(dir), before.replace("a/b-fp", "EVIL"))
    const r = repairSuppressions(dir, false)
    expect(r.breaks).toEqual([1])
    expect(fs.readFileSync(r.backup as string, "utf-8")).toBe(
      before.replace("a/b-fp", "EVIL")
    )
  })

  it("includeUnsigned が偽なら署名の無い行を消さず残し、真なら元の位置で取り込む", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    fs.appendFileSync(
      file(dir),
      `${JSON.stringify({ fingerprint: "a/b-fp", ruling: "false-positive", ruleId: "a/b", evaluationId: "ev-0", at: "t" })}\n`
    )
    retireSuppressions(dir, { fingerprint: "a/b-fp" }, "x")
    repairSuppressions(dir, false)
    expect(readSuppressionLog(dir).unsigned).toBe(1)
    repairSuppressions(dir, true)
    // 署名の無い行は取り消しの行より前にあったので、取り消しの対象になる
    expect(readSuppressions(dir, () => false)).toEqual({
      fingerprints: new Set(),
      tampered: false,
      unsigned: 0
    })
  })

  it("500字を超える署名の無い行は、作り直しで取り込まない", () => {
    const dir = tmp()
    fs.writeFileSync(
      file(dir),
      `${JSON.stringify({ fingerprint: "long", ruling: "false-positive", ruleId: "a/b", evaluationId: "ev-0", at: "t", pad: "x".repeat(600) })}\n`
    )
    expect(repairSuppressions(dir, true)).toMatchObject({
      adopted: 0,
      dropped: 1
    })
    expect(readSuppressions(dir, () => false).fingerprints).toEqual(new Set())
  })

  it("JSON として読めるがオブジェクトでない行は壊れた行として扱う", () => {
    const dir = tmp()
    fs.writeFileSync(file(dir), "[]\n5\n")
    expect(readSuppressionLog(dir)).toMatchObject({
      tampered: true,
      unsigned: 0,
      breaks: [1, 2]
    })
  })

  it("ロックが参照先の無い symlink でも、待ちの上限で止まる", () => {
    const dir = tmp()
    fs.mkdirSync(dir, { recursive: true })
    fs.symlinkSync(path.join(dir, "nowhere"), `${file(dir)}.lock`)
    const t = performance.now()
    expect(() =>
      appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    ).toThrow(/ロックを取れない/)
    expect(performance.now() - t).toBeLessThan(10_000)
  }, 15_000)

  it("他のプロセスのロックは、自分の処理の後に消さない", () => {
    const dir = tmp()
    appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1")
    expect(fs.existsSync(`${file(dir)}.lock`)).toBe(false)
  })

  it("ロックが残っていても、古ければ外して書ける", () => {
    const dir = tmp()
    const lock = `${file(dir)}.lock`
    fs.writeFileSync(lock, "")
    const old = new Date(Date.now() - 120_000)
    fs.utimesSync(lock, old, old)
    expect(
      appendSuppressions(dir, [record("a/b", "rule", "excerpt")], "ev-1").count
    ).toBe(1)
    expect(fs.existsSync(lock)).toBe(false)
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
