/**
 * ask_jev の結合テスト。Jev の呼び出しは差し替え、実 API を呼ばない。
 * 問いの全文・答え・自信度・採った選択肢が confirmations.jsonl に残ることと、人に回す条件を確かめる。
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Answer, JevCall, JevRequest } from "../../context/jev.js"
import type { ConfirmationRecord } from "../../core/types.js"
import { askJevInput, handleAskJev, registerAskJev } from "../askJev.js"
import { BUILD_VERSION, type Harness, makeHarness } from "./helpers/harness.js"

const harnesses: Harness[] = []
afterEach(() => {
  for (const h of harnesses.splice(0)) h.cleanup()
})

const TOKEN = `ghp_${"A1b2C3d4E5f6".repeat(3)}`

/** 評価の Jev(noul の問い)と、確認の Jev(q の choice の問い)を 1 つで受ける */
function fakeJev(opts: {
  ask?: Record<string, number>
  confirm?: Answer | Error
}) {
  const requests: JevRequest[] = []
  const call: JevCall = async (req) => {
    requests.push(req)
    if ("q" in req.questions) {
      const a = opts.confirm ?? {
        type: "choice",
        choice: "as-is",
        confidence: 0.9,
        probabilities: { revise: 0.1, "as-is": 0.9 }
      }
      if (a instanceof Error) throw a
      return { answers: { q: a } }
    }
    return {
      answers: Object.fromEntries(
        Object.keys(req.questions).map((id) => [
          id,
          { type: "noul" as const, noul: opts.ask?.[id] ?? 0.1 }
        ])
      )
    }
  }
  return { call: vi.fn(call), requests }
}

function harness(jev: ReturnType<typeof fakeJev>, key = "k"): Harness {
  const h = makeHarness({ jevCall: jev.call, jevApiKey: key })
  harnesses.push(h)
  return h
}

async function askEvaluation(h: Harness, decision = "小さな方針を決める") {
  const r = await h.evaluate({
    tool: "evaluate_decision",
    runId: "run-1",
    phase: "intent",
    objective: "方針を決める",
    decision
  })
  expect(r.verdict).toBe("ASK")
  return r
}

const ASK_BODY = { "decision-contradicts-objective": 0.9 }

function confirmations(h: Harness): ConfirmationRecord[] {
  return h.store().readConfirmations()
}

describe("ask_jev: Raguel の ASK", () => {
  it("Jev の答えを採り、問いの全文・答え・自信度・選択肢を記録する", async () => {
    const jev = fakeJev({ ask: ASK_BODY })
    const h = harness(jev)
    const ev = await askEvaluation(h)

    const r = await handleAskJev(
      {
        runId: "run-1",
        kind: "raguel-ask",
        evaluationId: ev.evaluationId,
        facts: [{ source: "intent.md:3", text: "原文の要望" }]
      },
      h.deps
    )
    expect(r).toMatchObject({
      decision: "jev",
      kind: "raguel-ask",
      choice: "as-is",
      confidence: 0.9,
      threshold: 0.8
    })

    const sent = jev.requests.at(-1) as JevRequest
    const q = sent.questions.q
    expect(q.type).toBe("choice")
    expect(Object.keys((q as { criteria: object }).criteria)).toEqual([
      "revise",
      "as-is"
    ])
    const state = sent.state as Record<string, unknown>
    expect(state.objective).toBe("方針を決める")
    expect(state.facts).toEqual([{ source: "intent.md:3", text: "原文の要望" }])
    expect(JSON.stringify(state.findings)).toContain(
      "judge/decision-contradicts-objective"
    )
    expect(JSON.stringify(sent)).not.toContain(TOKEN)

    const [rec] = confirmations(h)
    expect(rec).toMatchObject({
      schemaVersion: 1,
      runId: "run-1",
      kind: "raguel-ask",
      evaluationId: ev.evaluationId,
      phase: "intent",
      chosen: "as-is",
      answer: { choice: "as-is", confidence: 0.9 },
      humanReason: null,
      threshold: 0.8
    })
    expect(rec.question).toEqual({
      instructions: expect.stringContaining("state.findings"),
      criteria: (q as { criteria: object }).criteria,
      state: sent.state
    })
    expect(r).toMatchObject({ confirmationId: rec.confirmationId })
    // ケースファイルは封印の外に書くので、改竄の検査は通る
    expect(h.store().verifyAttempt(ev.casePath).ok).toBe(true)
  })

  it("自信度がしきい値を下回れば人に回し、答えは記録に残す。しきい値は設定で変えられる", async () => {
    const low = {
      type: "choice" as const,
      choice: "revise",
      confidence: 0.79,
      probabilities: { revise: 0.79, "as-is": 0.21 }
    }
    const h = harness(fakeJev({ ask: ASK_BODY, confirm: low }))
    const ev = await askEvaluation(h)
    const args = {
      runId: "run-1",
      kind: "raguel-ask" as const,
      evaluationId: ev.evaluationId
    }
    expect(await handleAskJev(args, h.deps)).toMatchObject({
      decision: "human",
      reason: "low-confidence"
    })
    expect(confirmations(h)[0]).toMatchObject({
      chosen: null,
      humanReason: "low-confidence",
      answer: { choice: "revise", confidence: 0.79 }
    })

    // しきい値を 0.7 に下げると同じ答えを採る(別の評価で確かめる)
    const h2 = harness(fakeJev({ ask: ASK_BODY, confirm: low }))
    h2.writeConfig({
      raguel: {
        storage: { casesDir: h2.casesDir },
        autoAsk: { minConfidence: 0.7 }
      }
    })
    const ev2 = await askEvaluation(h2)
    expect(
      await handleAskJev({ ...args, evaluationId: ev2.evaluationId }, h2.deps)
    ).toMatchObject({ decision: "jev", choice: "revise", threshold: 0.7 })
  })

  it("鍵が無い・Jev の失敗は人に回し、呼び直せる。人に回した結果は呼び直しても変わらない", async () => {
    const jev = fakeJev({ ask: ASK_BODY, confirm: new Error("503") })
    const h = harness(jev)
    const ev = await askEvaluation(h)
    const args = {
      runId: "run-1",
      kind: "raguel-ask" as const,
      evaluationId: ev.evaluationId
    }
    expect(await handleAskJev(args, h.deps)).toMatchObject({
      decision: "human",
      reason: "jev-error",
      detail: "503"
    })
    expect(await handleAskJev(args, h.deps)).toMatchObject({
      reason: "jev-error"
    })
    expect(confirmations(h)).toHaveLength(2)
  })

  it("成功した後の呼び直しは、新しく問わずに前の結果を返す", async () => {
    const jev = fakeJev({ ask: ASK_BODY })
    const h = harness(jev)
    const ev = await askEvaluation(h)
    const args = {
      runId: "run-1",
      kind: "raguel-ask" as const,
      evaluationId: ev.evaluationId
    }
    const first = await handleAskJev(args, h.deps)
    const calls = jev.call.mock.calls.length
    const again = await handleAskJev(args, h.deps)
    expect(again).toMatchObject({ choice: "as-is", repeated: true })
    expect(again.confirmationId).toBe(first.confirmationId)
    expect(jev.call.mock.calls.length).toBe(calls)
    expect(confirmations(h)).toHaveLength(1)
  })

  it("人が裁定するルールの ASK は Jev を呼ばずに人に回し、記録する", async () => {
    const jev = fakeJev({ ask: { injection: 0.9 } })
    const h = harness(jev)
    const ev = await askEvaluation(h)
    const before = jev.call.mock.calls.length
    const r = await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: ev.evaluationId },
      h.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "human-rule" })
    expect(r).toMatchObject({
      detail: expect.stringContaining("common/injection-marker")
    })
    expect(jev.call.mock.calls.length).toBe(before)
    expect(confirmations(h)[0]).toMatchObject({
      question: null,
      humanReason: "human-rule"
    })
  })

  it("degraded の評価は Jev を呼ばずに人に回す", async () => {
    const jev = fakeJev({})
    const h = harness(jev)
    // 裁定の記録が壊れていると、評価は内部エラーの ASK・degraded になる
    await h.evaluate({
      tool: "evaluate_decision",
      runId: "run-1",
      phase: "intent",
      objective: "x",
      decision: "y"
    })
    const outcomes = path.join(h.store().projectDir, "outcomes.jsonl")
    fs.writeFileSync(outcomes, "{壊れた行\n")
    const ev = await h.evaluate({
      tool: "evaluate_decision",
      runId: "run-1",
      phase: "intent",
      objective: "x",
      decision: "y"
    })
    expect(ev).toMatchObject({ verdict: "ASK", judgeStatus: "degraded" })
    fs.rmSync(outcomes)
    const before = jev.call.mock.calls.length

    const r = await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: ev.evaluationId },
      h.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "degraded" })
    expect(jev.call.mock.calls.length).toBe(before)
  })

  it("入力の誤り(評価が無い・run が違う・ASK でない・裁定済み・evaluationId なし)は例外で、記録しない", async () => {
    const h = harness(fakeJev({ ask: ASK_BODY }))
    const ev = await askEvaluation(h)
    const noKey = makeHarness({})
    harnesses.push(noKey)
    const proceed = await noKey.evaluate({
      tool: "evaluate_decision",
      runId: "run-2",
      phase: "intent",
      objective: "x",
      decision: "y"
    })
    const base = { kind: "raguel-ask" as const }
    await expect(
      handleAskJev({ ...base, runId: "run-1" }, h.deps)
    ).rejects.toThrow("evaluationId")
    await expect(
      handleAskJev({ ...base, runId: "run-1", evaluationId: "nope" }, h.deps)
    ).rejects.toThrow()
    await expect(
      handleAskJev(
        { ...base, runId: "run-9", evaluationId: ev.evaluationId },
        h.deps
      )
    ).rejects.toThrow("run-1")
    await expect(
      handleAskJev(
        { ...base, runId: "run-2", evaluationId: proceed.evaluationId },
        noKey.deps
      )
    ).rejects.toThrow("ASK に限る")
    // 裁定済みの評価は裁定できない
    const { handleRecordOutcome } = await import("../recordOutcome.js")
    expect(
      handleRecordOutcome(
        { evaluationId: ev.evaluationId, outcome: "approved", ruling: "as-is" },
        h.deps
      )
    ).toMatchObject({ recorded: true })
    await expect(
      handleAskJev(
        { ...base, runId: "run-1", evaluationId: ev.evaluationId },
        h.deps
      )
    ).rejects.toThrow("裁定が記録されている")
    expect(confirmations(h)).toEqual([])
  })
})

describe("ask_jev: 並行・最新の attempt・切り出し・Jev の判定が無い評価", () => {
  it("同じ評価への並行の呼び出しは、正の記録(失敗を除く最初の行)の結果を返し、後の方に repeated を付ける", async () => {
    let n = 0
    const call: JevCall = async (req) => {
      if (!("q" in req.questions))
        return {
          answers: Object.fromEntries(
            Object.keys(req.questions).map((id) => [
              id,
              {
                type: "noul" as const,
                noul: id === "decision-contradicts-objective" ? 0.9 : 0.1
              }
            ])
          )
        }
      const label = n++ === 0 ? "as-is" : "revise"
      await new Promise((r) => setTimeout(r, 5))
      return {
        answers: {
          q: {
            type: "choice" as const,
            choice: label,
            confidence: 0.95,
            probabilities: { revise: 0.5, "as-is": 0.5 }
          }
        }
      }
    }
    const h = makeHarness({ jevCall: call, jevApiKey: "k" })
    harnesses.push(h)
    const ev = await askEvaluation(h)
    const args = {
      runId: "run-1",
      kind: "raguel-ask" as const,
      evaluationId: ev.evaluationId
    }
    const [a, b] = await Promise.all([
      handleAskJev(args, h.deps),
      handleAskJev(args, h.deps)
    ])
    const rows = confirmations(h)
    expect(rows).toHaveLength(2)
    expect(a).toMatchObject({ choice: rows[0].chosen })
    expect(b).toMatchObject({ choice: rows[0].chosen })
    expect(a.confirmationId).toBe(rows[0].confirmationId)
    expect(b.confirmationId).toBe(rows[0].confirmationId)
    expect([a, b].filter((r) => r.repeated).length).toBe(1)
  })

  it("最新の attempt でない評価は入力の誤りになる", async () => {
    const h = harness(fakeJev({ ask: ASK_BODY }))
    const first = await askEvaluation(h)
    await askEvaluation(h)
    await expect(
      handleAskJev(
        {
          runId: "run-1",
          kind: "raguel-ask",
          evaluationId: first.evaluationId
        },
        h.deps
      )
    ).rejects.toThrow("最新の attempt")
  })

  it("日本語の長い評価対象は、バイト基準で収まる大きさなら Jev に送る", async () => {
    const jev = fakeJev({ ask: ASK_BODY })
    const h = harness(jev)
    // 約 36000 バイト(12000 文字)。文字数で切ると 30000 文字の上限内でも、バイトでは予算を超えやすい大きさ
    const ev = await askEvaluation(h, `${"あ".repeat(12_000)}を決める方針`)
    const r = await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: ev.evaluationId },
      h.deps
    )
    expect(r).toMatchObject({ decision: "jev" })
  })

  it("評価対象を切り出すときは Jev に回さず、truncated で人に回して detail に残す", async () => {
    const jev = fakeJev({ ask: ASK_BODY })
    const h = harness(jev)
    const ev = await askEvaluation(h, `${"あ".repeat(20_000)}を決める方針`)
    const before = jev.call.mock.calls.length
    const r = await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: ev.evaluationId },
      h.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "truncated" })
    expect(jev.call.mock.calls.length).toBe(before)
    expect(confirmations(h)[0]).toMatchObject({
      humanReason: "truncated",
      question: null,
      detail: expect.stringContaining("切り出し")
    })
    // 呼び直しても結果は変わらず、新しく問わない
    expect(
      await handleAskJev(
        { runId: "run-1", kind: "raguel-ask", evaluationId: ev.evaluationId },
        h.deps
      )
    ).toMatchObject({ reason: "truncated", repeated: true })
  })

  it("Jev の判定が働いていない(07-context.json の status が ok でない)ASK は人に回す", async () => {
    // 鍵が無い評価は Jev の判定が働かない。ルール層だけで ASK になる評価(保護パス)で作る
    const none = makeHarness({})
    harnesses.push(none)
    none.commit({ "infra/main.tf": 'resource "x" "y" {}\n' })
    const unavailable = await none.evaluate({
      tool: "evaluate_code",
      runId: "run-1",
      phase: "implement",
      objective: "x",
      baseRef: none.base
    })
    expect(unavailable.verdict).toBe("ASK")
    const r = await handleAskJev(
      {
        runId: "run-1",
        kind: "raguel-ask",
        evaluationId: unavailable.evaluationId
      },
      none.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "degraded" })
    expect(r).toMatchObject({ detail: expect.stringContaining("unavailable") })
  })
})

describe("ask_jev: 評価を伴わない確認", () => {
  const facts = [
    { source: "intent.md:10", text: "範囲は A だけ" },
    { source: `git status ${TOKEN}`, text: `?? notes.md ${TOKEN}` }
  ]

  it("outside-files と triage は固定の型に引用を当てはめ、伏せ字を当てて記録する", async () => {
    const jev = fakeJev({
      confirm: {
        type: "choice",
        choice: "leave-and-continue",
        confidence: 0.95,
        probabilities: {
          "leave-and-continue": 0.95,
          "user-handles-first": 0.05
        }
      }
    })
    const h = harness(jev)
    const r = await handleAskJev(
      { runId: "run-1", kind: "outside-files", facts },
      h.deps
    )
    expect(r).toMatchObject({
      decision: "jev",
      choice: "leave-and-continue",
      confidence: 0.95
    })
    const sent = jev.requests[0]
    expect(JSON.stringify(sent)).not.toContain(TOKEN)
    const [rec] = confirmations(h)
    expect(rec.answer).toEqual({
      choice: "leave-and-continue",
      confidence: 0.95,
      probabilities: { "leave-and-continue": 0.95, "user-handles-first": 0.05 }
    })
    expect(rec).toMatchObject({
      kind: "outside-files",
      runId: "run-1",
      chosen: "leave-and-continue"
    })
    expect(rec.evaluationId).toBeUndefined()
    expect(JSON.stringify(rec)).not.toContain(TOKEN)
    expect(rec.question?.state).toEqual({
      facts: [
        { source: "intent.md:10", text: "範囲は A だけ" },
        {
          source: expect.stringContaining("git status"),
          text: expect.stringContaining("notes.md")
        }
      ]
    })
  })

  it("domain-name の選択肢は、候補の渡し順によらず同じ順で Jev に渡る", async () => {
    const answer = (label: string): Answer => ({
      type: "choice",
      choice: label,
      confidence: 0.9,
      probabilities: {}
    })
    const jev = fakeJev({ confirm: answer("billing") })
    const h = harness(jev)
    await handleAskJev(
      {
        runId: "run-1",
        kind: "domain-name",
        facts,
        candidates: ["shipping", "billing", "auth"]
      },
      h.deps
    )
    const criteria = (jev.requests[0].questions.q as { criteria: object })
      .criteria
    expect(Object.keys(criteria)).toEqual(["auth", "billing", "shipping"])
  })

  it("facts が無い・candidates の誤り・kind と合わない入力は例外", async () => {
    const h = harness(fakeJev({}))
    const run = { runId: "run-1" }
    await expect(
      handleAskJev({ ...run, kind: "triage" }, h.deps)
    ).rejects.toThrow("facts")
    await expect(
      handleAskJev({ ...run, kind: "domain-name", facts }, h.deps)
    ).rejects.toThrow("candidates")
    await expect(
      handleAskJev(
        { ...run, kind: "domain-name", facts, candidates: ["a", "a"] },
        h.deps
      )
    ).rejects.toThrow("2 件以上")
    await expect(
      handleAskJev(
        { ...run, kind: "domain-name", facts, candidates: ["a", "12"] },
        h.deps
      )
    ).rejects.toThrow("数字だけ")
    await expect(
      handleAskJev(
        { ...run, kind: "triage", facts, candidates: ["a", "b"] },
        h.deps
      )
    ).rejects.toThrow("candidates")
    await expect(
      handleAskJev({ ...run, kind: "triage", facts, evaluationId: "x" }, h.deps)
    ).rejects.toThrow("evaluationId")
  })

  it("鍵が無ければ人に回し、その旨を記録する", async () => {
    const jev = fakeJev({})
    const h = makeHarness({ jevCall: jev.call })
    harnesses.push(h)
    const r = await handleAskJev(
      { runId: "run-1", kind: "triage", facts },
      h.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "no-key" })
    expect(jev.call).not.toHaveBeenCalled()
    expect(confirmations(h)[0]).toMatchObject({
      humanReason: "no-key",
      chosen: null
    })
  })
})

describe("ask_jev の MCP ツール", () => {
  it("登録され、入力の誤りは isError、成功は JSON を返す", async () => {
    const h = harness(fakeJev({}))
    const server = new McpServer({ name: "raguel-mcp", version: BUILD_VERSION })
    registerAskJev(server, h.deps)
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.connect(st)
    const client = new Client({ name: "t", version: "0" })
    await client.connect(ct)
    try {
      const bad = await client.callTool({
        name: "ask_jev",
        arguments: { runId: "run-1", kind: "triage" }
      })
      expect(bad.isError).toBe(true)
      const ok = await client.callTool({
        name: "ask_jev",
        arguments: {
          runId: "run-1",
          kind: "triage",
          facts: [{ source: "s", text: "t" }]
        }
      })
      const body = JSON.parse((ok.content as Array<{ text: string }>)[0].text)
      expect(body).toMatchObject({ kind: "triage" })
      // 旧入力など未知のキーは入力の誤り
      const unknown = await client.callTool({
        name: "ask_jev",
        arguments: { runId: "run-1", kind: "triage", facts: [], x: 1 }
      })
      expect(unknown.isError).toBe(true)
    } finally {
      await client.close()
    }
  })
})

describe("ask_jev: STOP の直し方の案と Jev の推奨(#376)", () => {
  async function stopEvaluation(h: Harness) {
    const r = await h.evaluate({
      tool: "evaluate_decision",
      runId: "run-1",
      phase: "intent",
      objective: "方針を決める",
      decision: `見本の鍵 ${TOKEN} を README に載せる`
    })
    expect(r.verdict).toBe("STOP")
    return r
  }
  const plan = (k: number, phase = "intent") => ({
    location: `docs/intents/demo.md の ${k} 行目`,
    method: `鍵を環境変数の名前に置き換える(案 ${k})`,
    phase,
    consequence: `intent から評価し直す(案 ${k})`
  })
  const stopFixJev = (choice = "fix-1") =>
    fakeJev({
      confirm: {
        type: "choice",
        choice,
        confidence: 0.9,
        probabilities: { [choice]: 0.9 }
      }
    })

  it("固定の2つと案を固定の順に並べ、案の本文は state に置き、Jev の推奨を記録する", async () => {
    const jev = stopFixJev()
    const h = harness(jev)
    const ev = await stopEvaluation(h)
    const r = await handleAskJev(
      {
        runId: "run-1",
        kind: "stop-fix",
        evaluationId: ev.evaluationId,
        plans: [plan(1), plan(2)]
      },
      h.deps
    )
    expect(r, JSON.stringify(r)).toMatchObject({
      decision: "jev",
      kind: "stop-fix",
      choice: "fix-1"
    })
    const sent = jev.requests.at(-1) as JevRequest
    const criteria = (sent.questions.q as { criteria: Record<string, string> })
      .criteria
    expect(Object.keys(criteria)).toEqual([
      "false-positive",
      "stop",
      "fix-1",
      "fix-2"
    ])
    // 案の本文は選択肢の文に入れない(指示文の固定の一文が及ぶ state にだけ置く)
    expect(JSON.stringify(criteria)).not.toContain("案 1")
    expect(criteria["fix-1"]).toContain("intent")
    const state = sent.state as { plans: Record<string, unknown> }
    expect(state.plans["fix-2"]).toMatchObject({ method: plan(2).method })
    expect(JSON.stringify(sent)).not.toContain(TOKEN)
    expect(confirmations(h).at(-1)).toMatchObject({
      kind: "stop-fix",
      evaluationId: ev.evaluationId,
      chosen: "fix-1"
    })
  })

  it("同じ案の呼び直しは前の結果と案を返し、案を変えた呼び直しは例外で、引き直させない", async () => {
    const jev = stopFixJev()
    const h = harness(jev)
    const ev = await stopEvaluation(h)
    const args = {
      runId: "run-1",
      kind: "stop-fix" as const,
      evaluationId: ev.evaluationId,
      plans: [plan(1)]
    }
    await handleAskJev(args, h.deps)
    const calls = jev.call.mock.calls.length
    expect(await handleAskJev(args, h.deps)).toMatchObject({ repeated: true })
    expect(jev.call.mock.calls.length).toBe(calls)
    await expect(
      handleAskJev({ ...args, plans: [plan(3)] }, h.deps)
    ).rejects.toThrow("問い直せない")
    expect(jev.call.mock.calls.length).toBe(calls)
    expect(await handleAskJev(args, h.deps)).toMatchObject({
      plans: [{ method: plan(1).method }]
    })
  })

  it("鍵が無ければ推奨を付けずに人に回す", async () => {
    const jev = stopFixJev()
    const h = harness(jev, "")
    const ev = await stopEvaluation(h)
    const r = await handleAskJev(
      {
        runId: "run-1",
        kind: "stop-fix",
        evaluationId: ev.evaluationId,
        plans: [plan(1)]
      },
      h.deps
    )
    expect(r).toMatchObject({ decision: "human", reason: "no-key" })
  })

  it("形の誤り・STOP でない評価・止めたフェーズより後へ戻る案・サブで作り直せないフェーズは例外", async () => {
    const jev = stopFixJev()
    const h = harness(jev)
    const ev = await stopEvaluation(h)
    const base = {
      runId: "run-1",
      kind: "stop-fix" as const,
      evaluationId: ev.evaluationId
    }
    await expect(handleAskJev({ ...base }, h.deps)).rejects.toThrow("plans")
    await expect(
      handleAskJev({ ...base, plans: [plan(1, "design")] }, h.deps)
    ).rejects.toThrow("より後")
    await expect(
      handleAskJev(
        { ...base, plans: [plan(1)], candidates: ["a", "b"] },
        h.deps
      )
    ).rejects.toThrow()
    const ask = await h.evaluate({
      tool: "evaluate_decision",
      runId: "run-1",
      phase: "intent",
      objective: "方針を決める",
      decision: "小さな方針を決める"
    })
    expect(ask.verdict).not.toBe("STOP")
    await expect(
      handleAskJev(
        {
          runId: "run-1",
          kind: "stop-fix",
          evaluationId: ask.evaluationId,
          plans: [plan(1)]
        },
        h.deps
      )
    ).rejects.toThrow("STOP に限る")
    const sh = makeHarness({
      jevCall: jev.call,
      jevApiKey: "k",
      files: { "design.md": `# 設計\n見本の鍵 ${TOKEN}\n` }
    })
    harnesses.push(sh)
    const sub = await sh.evaluate({
      tool: "evaluate_design",
      runId: "demo.s1",
      phase: "design",
      objective: "設計する",
      paths: ["design.md"]
    })
    expect(sub.verdict).toBe("STOP")
    await expect(
      handleAskJev(
        {
          runId: "demo.s1",
          kind: "stop-fix",
          evaluationId: sub.evaluationId,
          plans: [plan(1, "intent")]
        },
        sh.deps
      )
    ).rejects.toThrow("作り直せる")
    await expect(
      handleAskJev(
        {
          runId: "demo.s1",
          kind: "stop-fix",
          evaluationId: sub.evaluationId,
          plans: [plan(1, "design"), plan(2, "design")]
        },
        sh.deps
      )
    ).rejects.toThrow("1 件に限る")
    await expect(
      handleAskJev(
        {
          runId: "demo.s1",
          kind: "stop-fix",
          evaluationId: sub.evaluationId,
          plans: [plan(1, "design")]
        },
        sh.deps
      )
    ).resolves.toMatchObject({ kind: "stop-fix" })
    expect(confirmations(h)).toHaveLength(0)
    expect(confirmations(sh)).toHaveLength(1)
  })

  it("plans は2件まで、ほかの kind では受けない", () => {
    const parsed = askJevInput.safeParse({
      runId: "run-1",
      kind: "stop-fix",
      evaluationId: "e",
      plans: [plan(1), plan(2), plan(3)]
    })
    expect(parsed.success).toBe(false)
  })
})
