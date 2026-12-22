import { expect, test } from "bun:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import {
  ElicitRequestSchema,
  McpError
} from "@modelcontextprotocol/sdk/types.js"
import {
  APPROVAL_SCHEMA,
  APPROVAL_TIMEOUT_MS,
  createAsker,
  type ElicitResultLike,
  elicitThrough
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

test("elicit に、文面と上限の 120000 を渡す", async () => {
  const calls: [string, number][] = []
  const ask = createAsker(async (message, timeoutMs) => {
    calls.push([message, timeoutMs])
    return { action: "cancel" }
  })
  await ask("文面")
  expect(APPROVAL_TIMEOUT_MS).toBe(120_000)
  expect(calls).toEqual([["文面", 120_000]])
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

const timeoutError = () =>
  Object.assign(new Error("Request timed out"), { code: -32001 })

test("上限の時間が過ぎた後に、上限を超えた旨の例外(符号 -32001)を受け取ったら timed-out", async () => {
  const ask = createAsker(async (_message, timeoutMs) => {
    await new Promise((r) => setTimeout(r, timeoutMs + 10))
    throw timeoutError()
  }, 30)
  expect(await ask("m")).toBe("timed-out")
})

test("上限の時間が過ぎる前に受け取った符号 -32001 の例外は、cancelled", async () => {
  const ask = createAsker(async () => {
    throw timeoutError()
  }, 5000)
  expect(await ask("m")).toBe("cancelled")
})

test("接続が切れた旨の例外(符号 -32000)は cancelled", async () => {
  const ask = createAsker(async () => {
    throw Object.assign(new Error("Connection closed"), { code: -32000 })
  })
  expect(await ask("m")).toBe("cancelled")
})

/** SDK のサーバーとクライアントを、メモリの中でつなぐ */
async function connected(capabilities: object, answers: boolean) {
  const server = new McpServer({ name: "s", version: "0" })
  const client = new Client({ name: "c", version: "0" }, { capabilities })
  if (answers)
    client.setRequestHandler(ElicitRequestSchema, async () => ({
      action: "accept" as const,
      content: { approve: true }
    }))
  else if ("elicitation" in capabilities)
    client.setRequestHandler(ElicitRequestSchema, () => new Promise(() => {}))
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  return server
}

test("SDK のクライアントが答えないまま上限を過ぎたら timed-out", async () => {
  const server = await connected({ elicitation: {} }, false)
  const ask = createAsker(elicitThrough(server.server), 200)
  expect(await ask("m")).toBe("timed-out")
})

test("SDK のクライアントが elicitation に対応しなければ cancelled", async () => {
  const server = await connected({}, false)
  const ask = createAsker(elicitThrough(server.server), 200)
  expect(await ask("m")).toBe("cancelled")
})

test("SDK のクライアントが承認を返せば approved", async () => {
  const server = await connected({ elicitation: {} }, true)
  const ask = createAsker(elicitThrough(server.server), 2000)
  expect(await ask("m")).toBe("approved")
})

test("SDK のクライアントが、すぐに符号 -32001 のエラーを返しても、cancelled", async () => {
  const server = new McpServer({ name: "s", version: "0" })
  const client = new Client(
    { name: "c", version: "0" },
    { capabilities: { elicitation: {} } }
  )
  client.setRequestHandler(ElicitRequestSchema, async () => {
    throw new McpError(-32001, "クライアントが返したエラー")
  })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const ask = createAsker(elicitThrough(server.server), 5000)
  expect(await ask("m")).toBe("cancelled")
})
