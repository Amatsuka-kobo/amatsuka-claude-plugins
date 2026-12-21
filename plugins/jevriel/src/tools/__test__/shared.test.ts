import { describe, expect, it } from "bun:test"
import { RateLimitError } from "@typesafe-ai/sdk"
import {
  clientProjectDir,
  createToolDeps,
  errorResponse,
  evidenceSchema,
  jevErrorResponse,
  nameSchema,
  notConfiguredResponse,
  resolveProjectDir,
  scopeProjectDir,
  thresholdsSchema,
  toResponse,
  withProjectDir
} from "../shared.js"

function resultOf(response: {
  content: Array<{ type: "text"; text: string }>
}): unknown {
  return JSON.parse(response.content[0].text)
}

describe("toResponse", () => {
  it("serializes the result as indented JSON text", () => {
    const value = { ok: true, nested: { count: 2 } }
    expect(toResponse(value)).toEqual({
      content: [{ type: "text", text: JSON.stringify(value, null, 2) }]
    })
  })
})

describe("errorResponse", () => {
  it("sets isError and includes the error kind", () => {
    const response = errorResponse("invalid_input", "Invalid thresholds", {
      status: 400
    })

    expect(response.isError).toBe(true)
    expect(resultOf(response)).toEqual({
      error: {
        kind: "invalid_input",
        message: "Invalid thresholds",
        status: 400
      }
    })
  })

  it("wraps SDK errors as api_error with their class and HTTP metadata", () => {
    const sdkError = new RateLimitError(
      429,
      { error: { message: "rate limited" } },
      new Headers({
        "x-typesafe-request-id": "request-1"
      })
    )
    const response = jevErrorResponse(sdkError)

    expect(response.isError).toBe(true)
    expect(resultOf(response)).toEqual({
      error: {
        kind: "api_error",
        message: sdkError.message,
        errorClass: "RateLimitError",
        status: 429,
        requestId: "request-1"
      }
    })
  })

  it("creates the not_configured response", () => {
    expect(notConfiguredResponse().isError).toBe(true)
    expect(resultOf(notConfiguredResponse())).toMatchObject({
      error: { kind: "not_configured" }
    })
  })
})

describe("shared schemas", () => {
  it("provides the threshold, evidence, and name defaults", () => {
    expect(thresholdsSchema.parse({})).toEqual({
      satisfied: 0.8,
      unsatisfied: 0.2
    })
    expect(evidenceSchema.parse(undefined)).toBe("always")
    expect(nameSchema.parse(undefined)).toBeUndefined()
  })
})

describe("resolveProjectDir", () => {
  it("prefers CLAUDE_PROJECT_DIR", () => {
    expect(
      resolveProjectDir(
        { CLAUDE_PROJECT_DIR: "/project/from-env" },
        () => "/current"
      )
    ).toBe("/project/from-env")
  })

  it("uses cwd when CLAUDE_PROJECT_DIR is absent", () => {
    expect(resolveProjectDir({}, () => "/current")).toBe("/current")
  })

  it("creates tool dependencies from the supplied environment", () => {
    const env = { TYPESAFE_API_KEY: "test", CLAUDE_PROJECT_DIR: "/project" }
    const deps = createToolDeps(env)

    expect(deps.env).toBe(env)
    expect(deps.projectDir).toBe("/project")
    expect(deps.httpFetch).toBe(fetch)
    expect(deps.now()).toBeInstanceOf(Date)
    expect(typeof deps.jev).toBe("function")
  })
})

describe("clientProjectDir", () => {
  const base = {
    env: {},
    clientName: undefined,
    rootsSupported: false,
    listRoots: async (): Promise<string[]> => {
      throw new Error("roots/list を呼ばない")
    },
    meta: undefined
  }
  const sandbox = (uri: unknown) => ({
    "codex/sandbox-state": { sandboxCwd: uri }
  })

  it("CLAUDE_PROJECT_DIR があれば、クライアントから決めない", async () => {
    expect(
      await clientProjectDir({
        ...base,
        env: { CLAUDE_PROJECT_DIR: "/project" },
        rootsSupported: true,
        listRoots: async () => ["file:///root"]
      })
    ).toBeUndefined()
  })

  it("roots を宣言するクライアントでは、最初の file: の root を使う", async () => {
    expect(
      await clientProjectDir({
        ...base,
        rootsSupported: true,
        listRoots: async () => [
          "https://example.com/x",
          "file:///root",
          "file:///other"
        ]
      })
    ).toBe("/root")
    // 失敗と空の一覧は、起動時の値に任せる
    expect(
      await clientProjectDir({ ...base, rootsSupported: true })
    ).toBeUndefined()
    expect(
      await clientProjectDir({
        ...base,
        rootsSupported: true,
        listRoots: async () => []
      })
    ).toBeUndefined()
  })

  it("Codex では、呼び出しに付くサンドボックスの作業ディレクトリを使う", async () => {
    const codex = { ...base, clientName: "codex-mcp-client" }
    expect(
      await clientProjectDir({ ...codex, meta: sandbox("file:///work") })
    ).toBe("/work")
    for (const meta of [
      undefined,
      sandbox("file://remote/share"),
      sandbox("/not-a-url"),
      sandbox(1),
      { "codex/sandbox-state": "x" }
    ])
      expect(await clientProjectDir({ ...codex, meta })).toBeUndefined()
  })

  it("Codex 以外のクライアントでは、_meta を使わない", async () => {
    expect(
      await clientProjectDir({
        ...base,
        clientName: "grok-shell-jevriel",
        meta: sandbox("file:///work")
      })
    ).toBeUndefined()
  })
})

describe("scopeProjectDir", () => {
  it("登録したツールの中では、呼び出しごとに決めたディレクトリが deps.projectDir になる", async () => {
    type Callback = (args: unknown, extra: unknown) => Promise<unknown>
    const callbacks: Callback[] = []
    const server = {
      registerTool(_name: string, _config: unknown, cb: Callback) {
        callbacks.push(cb)
      }
    }
    const deps = createToolDeps({ CLAUDE_PROJECT_DIR: "/static" })
    // スプレッドで写した後に当て直した deps も、呼び出しごとの値を読む
    const copied = withProjectDir({ ...deps }, () => deps.projectDir)
    scopeProjectDir(server as never, async (meta) =>
      typeof meta?.dir === "string" ? meta.dir : undefined
    )
    server.registerTool("probe", {}, async () => [
      deps.projectDir,
      copied.projectDir
    ])

    expect(await callbacks[0]({}, { _meta: { dir: "/dynamic" } })).toEqual([
      "/dynamic",
      "/dynamic"
    ])
    // 決まらない呼び出しと、ツールの外では、起動時の値を使う
    expect(await callbacks[0]({}, {})).toEqual(["/static", "/static"])
    expect(deps.projectDir).toBe("/static")
  })
})
