import { expect, test } from "vitest"
import {
  APPROVAL_SCHEMA,
  APPROVAL_TIMEOUT_MS,
  createAsker,
  type ElicitResultLike
} from "../elicit.js"

const asker = (result: ElicitResultLike) => createAsker(async () => result)

test("accept で content.approve が true なら approved", async () => {
  expect(
    await asker({ action: "accept", content: { approve: true } })("m")
  ).toBe("approved")
})

test("accept で content.approve が false・真偽値でない値・content が無い場合は declined", async () => {
  const contents: (Record<string, unknown> | undefined)[] = [
    { approve: false },
    { approve: "true" },
    { approve: 1 },
    {},
    undefined
  ]
  for (const content of contents)
    expect(await asker({ action: "accept", content })("m")).toBe("declined")
})

test("decline なら declined", async () => {
  expect(await asker({ action: "decline" })("m")).toBe("declined")
})

test("cancel なら cancelled", async () => {
  expect(await asker({ action: "cancel" })("m")).toBe("cancelled")
})

test("elicit が例外を投げたら cancelled", async () => {
  const ask = createAsker(async () => {
    throw new Error("クライアントが elicitation に対応していない")
  })
  expect(await ask("m")).toBe("cancelled")
})

test("elicit に、文面と上限の 600000 を渡す", async () => {
  const calls: [string, number][] = []
  const ask = createAsker(async (message, timeoutMs) => {
    calls.push([message, timeoutMs])
    return { action: "cancel" }
  })
  await ask("文面")
  expect(APPROVAL_TIMEOUT_MS).toBe(600_000)
  expect(calls).toEqual([["文面", 600_000]])
})

test("timeoutMs を渡すと、その値を elicit に渡す", async () => {
  const calls: number[] = []
  const ask = createAsker(async (_message, timeoutMs) => {
    calls.push(timeoutMs)
    return { action: "cancel" }
  }, 50)
  await ask("m")
  expect(calls).toEqual([50])
})

test("入力は必須の真偽値1つで、既定は偽", () => {
  expect(APPROVAL_SCHEMA.type).toBe("object")
  expect(Object.keys(APPROVAL_SCHEMA.properties)).toEqual(["approve"])
  expect(APPROVAL_SCHEMA.properties.approve.type).toBe("boolean")
  expect(APPROVAL_SCHEMA.properties.approve.default).toBe(false)
  expect(APPROVAL_SCHEMA.required).toEqual(["approve"])
})
