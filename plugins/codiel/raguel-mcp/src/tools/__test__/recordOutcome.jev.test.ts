/**
 * record_outcome の Jev の裁定(jev-as-is・jev-revise、#375)。ask_jev の記録に基づくことと、
 * 判例を作らないこと、jev-as-is を裁定済みとして再提出の比較から外すことを確かめる。
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Answer, JevCall } from "../../context/jev.js"
import { handleAskJev } from "../askJev.js"
import { handleRecordOutcome } from "../recordOutcome.js"
import { type Harness, makeHarness } from "./helpers/harness.js"

const harnesses: Harness[] = []
afterEach(() => {
  for (const h of harnesses.splice(0)) h.cleanup()
})

/** 評価では ASK を出させ、確認では choice を返す Jev */
function harness(
  choice: string | Error,
  key = "k",
  asks: Record<string, number> = { "decision-contradicts-objective": 0.9 }
): Harness {
  const call: JevCall = async (req) => {
    if ("q" in req.questions) {
      if (choice instanceof Error) throw choice
      const a: Answer = {
        type: "choice",
        choice,
        confidence: 0.9,
        probabilities: { [choice]: 0.9 }
      }
      return { answers: { q: a } }
    }
    return {
      answers: Object.fromEntries(
        Object.keys(req.questions).map((id) => [
          id,
          {
            type: "noul" as const,
            noul: asks[id] ?? 0.1
          }
        ])
      )
    }
  }
  const h = makeHarness({ jevCall: vi.fn(call), jevApiKey: key })
  harnesses.push(h)
  return h
}

async function ask(h: Harness, decision = "小さな方針を決める") {
  const r = await h.evaluate({
    tool: "evaluate_decision",
    runId: "run-1",
    phase: "intent",
    objective: "方針を決める",
    decision
  })
  expect(r.verdict).toBe("ASK")
  return r.evaluationId as string
}

const record = (
  h: Harness,
  evaluationId: string,
  ruling: string,
  outcome: string
) =>
  handleRecordOutcome(
    {
      evaluationId,
      outcome: outcome as "approved",
      ruling: ruling as "jev-as-is"
    },
    h.deps
  )

describe("record_outcome: Jev の裁定(#375)", () => {
  it("Jev が as-is を選んだ評価に jev-as-is を記録でき、判例を作らない", async () => {
    const h = harness("as-is")
    const id = await ask(h)
    await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: id },
      h.deps
    )
    const r = record(h, id, "jev-as-is", "approved")
    expect(r).toMatchObject({ recorded: true, precedentId: null })
    expect(h.outcomes().at(-1)).toMatchObject({ ruling: "jev-as-is" })
  })

  it("Jev が revise を選んだ評価に jev-revise を記録でき、判例を作らない", async () => {
    const h = harness("revise")
    const id = await ask(h)
    await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: id },
      h.deps
    )
    expect(record(h, id, "jev-as-is", "approved")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("Jev が選んだのは revise")
    })
    expect(record(h, id, "jev-revise", "rejected")).toMatchObject({
      recorded: true,
      precedentId: null
    })
  })

  it("ask_jev の記録が無い・人に回した・outcome が合わないときは記録しない", async () => {
    const h = harness("as-is")
    const id = await ask(h)
    expect(record(h, id, "jev-as-is", "approved")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("ask_jev の記録が要る")
    })
    expect(record(h, id, "jev-as-is", "rejected")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("outcome approved")
    })

    const failing = harness(new Error("Jev の呼び出しの失敗"))
    const id2 = await ask(failing)
    // Jev の呼び出しの失敗は正の記録にならない
    await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: id2 },
      failing.deps
    )
    expect(record(failing, id2, "jev-as-is", "approved")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("ask_jev の記録が要る")
    })
  })

  it("人が裁定するルールの ASK と degraded の評価には、Jev の記録が無くても jev-as-is を記録しない", async () => {
    const human = harness("as-is", "k", { injection: 0.9 })
    const id = await ask(human)
    expect(record(human, id, "jev-as-is", "approved")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("common/injection-marker")
    })

    const h = harness("as-is", "k", {})
    // 裁定の記録が壊れていると、評価は内部エラーの ASK・degraded になる
    const evaluate = () =>
      h.evaluate({
        tool: "evaluate_decision",
        runId: "run-1",
        phase: "intent",
        objective: "x",
        decision: "y"
      })
    await evaluate()
    const outcomes = path.join(h.store().projectDir, "outcomes.jsonl")
    fs.writeFileSync(outcomes, "{壊れた行\n")
    const ev = await evaluate()
    expect(ev).toMatchObject({ verdict: "ASK", judgeStatus: "degraded" })
    fs.rmSync(outcomes)
    expect(
      record(h, ev.evaluationId as string, "jev-as-is", "approved")
    ).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("degraded")
    })
  })

  it("人の裁定が既にある評価には、Jev の裁定を書き足せない", async () => {
    const h = harness("as-is")
    const id = await ask(h)
    await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: id },
      h.deps
    )
    expect(record(h, id, "revise", "rejected")).toMatchObject({
      recorded: true
    })
    expect(record(h, id, "jev-as-is", "approved")).toMatchObject({
      recorded: false,
      reason: expect.stringContaining("既に裁定(revise)")
    })
  })

  it("jev-as-is の評価は裁定済みとして再提出の比べる相手に残らない", async () => {
    const h = harness("as-is")
    const id = await ask(h)
    await handleAskJev(
      { runId: "run-1", kind: "raguel-ask", evaluationId: id },
      h.deps
    )
    record(h, id, "jev-as-is", "approved")
    const [prior] = h.store().readPriorAttempts("run-1", "intent")
    expect(prior.hasRuling).toBe(true)
  })
})
