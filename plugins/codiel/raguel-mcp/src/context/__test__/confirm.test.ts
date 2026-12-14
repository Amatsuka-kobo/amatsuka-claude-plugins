import { describe, expect, it, vi } from "vitest"
import {
  askJev,
  buildAskQuestion,
  buildDomainQuestion,
  buildFixedQuestion,
  domainCriteria,
  type Question
} from "../confirm.js"
import type { Answer, JevCall, JevRequest } from "../jev.js"

const QUESTION: Question = buildFixedQuestion("triage", [
  { source: "review-1.md:3", text: "所見の原文" }
])
const OPTS = { minConfidence: 0.8, timeoutMs: 1000, apiKey: "k" }

function fake(answer: Answer | Error | "hang") {
  const requests: JevRequest[] = []
  const call: JevCall = (req, { signal }) => {
    requests.push(req)
    if (answer === "hang")
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason))
      )
    if (answer instanceof Error) return Promise.reject(answer)
    return Promise.resolve({ answers: { q: answer } })
  }
  return { call: vi.fn(call), requests }
}

const choice = (label: string, confidence: number): Answer => ({
  type: "choice",
  choice: label,
  confidence,
  probabilities: { "file-issue": 0.5, skip: 0.5 }
})

describe("askJev の判定", () => {
  it("自信度がしきい値と同じなら採り、下回れば人に回す", async () => {
    const at = await askJev(QUESTION, {
      ...OPTS,
      jevCall: fake(choice("skip", 0.8)).call
    })
    expect(at).toMatchObject({
      status: "chosen",
      answer: { choice: "skip", confidence: 0.8 }
    })

    const below = await askJev(QUESTION, {
      ...OPTS,
      jevCall: fake(choice("skip", 0.79)).call
    })
    expect(below).toMatchObject({
      status: "human",
      reason: "low-confidence",
      answer: { choice: "skip", confidence: 0.79 }
    })
  })

  it("鍵が無ければ Jev を呼ばずに人に回す", async () => {
    const jev = fake(choice("skip", 1))
    const r = await askJev(QUESTION, {
      ...OPTS,
      apiKey: "  ",
      jevCall: jev.call
    })
    expect(r).toMatchObject({ status: "human", reason: "no-key" })
    expect(jev.call).not.toHaveBeenCalled()
  })

  it("呼び出しの失敗・時間切れ・不正な答えは jev-error で人に回す", async () => {
    const failed = await askJev(QUESTION, {
      ...OPTS,
      jevCall: fake(new Error("503")).call
    })
    expect(failed).toMatchObject({
      status: "human",
      reason: "jev-error",
      detail: "503"
    })

    const slow = await askJev(QUESTION, {
      ...OPTS,
      timeoutMs: 20,
      jevCall: fake("hang").call
    })
    expect(slow).toMatchObject({ status: "human", reason: "jev-error" })
    expect((slow as { detail: string }).detail).toContain("時間の上限")

    for (const bad of [
      choice("unknown-label", 1),
      choice("skip", Number.NaN),
      choice("skip", 1.5),
      { ...choice("skip", 1), probabilities: { skip: Number.NaN } },
      { ...choice("skip", 1), probabilities: undefined as never },
      { type: "noul", noul: 1 } as Answer
    ]) {
      const r = await askJev(QUESTION, { ...OPTS, jevCall: fake(bad).call })
      expect(r).toMatchObject({ status: "human", reason: "jev-error" })
    }
  })

  it("入力が上限を超えたら Jev を呼ばずに jev-error で人に回す", async () => {
    const jev = fake(choice("skip", 1))
    const big = buildFixedQuestion("triage", [
      { source: "x", text: "あ".repeat(100_000) }
    ])
    const r = await askJev(big, { ...OPTS, jevCall: jev.call })
    expect(r).toMatchObject({ status: "human", reason: "over-limit" })
    expect(jev.call).not.toHaveBeenCalled()
  })

  it("minConfidence が 1 でも、自信度 1 は採る", async () => {
    const r = await askJev(QUESTION, {
      ...OPTS,
      minConfidence: 1,
      jevCall: fake(choice("skip", 1)).call
    })
    expect(r.status).toBe("chosen")
  })

  it("Jev へ渡す問いは、choice 1 問と model になる", async () => {
    const jev = fake(choice("skip", 1))
    await askJev(QUESTION, { ...OPTS, model: "m", jevCall: jev.call })
    expect(jev.requests[0]).toMatchObject({
      model: "m",
      state: QUESTION.state,
      questions: { q: { type: "choice", criteria: QUESTION.criteria } }
    })
  })
})

describe("問いの組み立て", () => {
  const facts = [{ source: "s", text: "t" }]

  it("選択肢は確認の種類ごとに固定の順で、帰結が同じ形式で付く", () => {
    const ask = buildAskQuestion({ objective: "o" })
    expect(Object.keys(ask.criteria)).toEqual(["revise", "as-is"])
    expect(
      Object.keys(buildFixedQuestion("outside-files", facts).criteria)
    ).toEqual(["leave-and-continue", "user-handles-first"])
    expect(Object.keys(buildFixedQuestion("triage", facts).criteria)).toEqual([
      "file-issue",
      "skip"
    ])
    for (const q of [
      ask,
      buildFixedQuestion("outside-files", facts),
      buildFixedQuestion("triage", facts),
      buildDomainQuestion(["b", "a"], facts)
    ]) {
      for (const consequence of Object.values(q.criteria))
        expect(consequence).toMatch(/^If chosen: .+\.$/)
    }
  })

  it("推奨の印と評価語を含まない", () => {
    const text = JSON.stringify([
      buildAskQuestion({}),
      buildFixedQuestion("outside-files", facts),
      buildFixedQuestion("triage", facts),
      buildDomainQuestion(["a", "b"], facts)
    ])
    expect(text).not.toMatch(
      /recommend|should|better|best|prefer|default|safer|\(推奨\)/i
    )
  })

  it("領域名の候補は、渡された順によらず同じ順に並び、重複を除く", () => {
    expect(
      Object.keys(domainCriteria(["zeta", "alpha", "mid", "alpha"]))
    ).toEqual(["alpha", "mid", "zeta"])
    expect(Object.keys(domainCriteria(["mid", "zeta", "alpha"]))).toEqual(
      Object.keys(domainCriteria(["alpha", "mid", "zeta"]))
    )
  })
})
