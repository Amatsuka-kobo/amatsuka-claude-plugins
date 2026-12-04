import { fileURLToPath } from "node:url"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { Context, type RootsSource } from "./context.js"
import { Diagnostics } from "./diagnostics.js"
import { APPROVAL_SCHEMA, createAsker } from "./elicit.js"
import { DEFAULT_TIMINGS } from "./timings.js"
import {
  DIAGNOSTICS_DESCRIPTION,
  DIAGNOSTICS_INPUT,
  INSTRUCTIONS,
  runDiagnostics
} from "./tools.js"

/** MCP の roots/list を、許可ディレクトリの取得元として包む */
function rootsSource(server: McpServer): RootsSource {
  return {
    async listRoots() {
      const { roots } = await server.server.listRoots()
      // file:// 以外の URI はディレクトリとして扱えないので捨てる
      return roots.flatMap((root) => {
        try {
          return root.uri.startsWith("file:") ? [fileURLToPath(root.uri)] : []
        } catch {
          return []
        }
      })
    },
    onChanged(handler) {
      server.server.setNotificationHandler(
        RootsListChangedNotificationSchema,
        () => handler()
      )
    }
  }
}

export async function main(): Promise<void> {
  const server = new McpServer(
    { name: "cogni-code", version: "0.1.0-dev" },
    { instructions: INSTRUCTIONS }
  )
  const context = new Context(
    rootsSource(server),
    process.env,
    DEFAULT_TIMINGS,
    createAsker((message, timeoutMs) =>
      server.server.elicitInput(
        { message, requestedSchema: APPROVAL_SCHEMA },
        { timeout: timeoutMs }
      )
    )
  )

  const diagnostics = new Diagnostics(DEFAULT_TIMINGS)
  server.registerTool(
    "diagnostics",
    {
      description: DIAGNOSTICS_DESCRIPTION,
      inputSchema: DIAGNOSTICS_INPUT,
      annotations: { readOnlyHint: true }
    },
    async ({ files }) => ({
      content: [
        {
          type: "text",
          text: await runDiagnostics(
            context,
            diagnostics,
            files,
            DEFAULT_TIMINGS
          )
        }
      ]
    })
  )

  let stopping = false
  const shutdown = () => {
    if (stopping) return
    stopping = true
    // 起動した言語サーバーをすべて止めてから終了する
    void context.stop().finally(() => process.exit(0))
  }
  process.on("SIGTERM", shutdown)
  process.on("SIGINT", shutdown)
  // StdioServerTransport は標準入力の終了を扱わないので、ここで受ける
  process.stdin.on("end", shutdown)

  await server.connect(new StdioServerTransport())
}

main().catch((err: unknown) => {
  process.stderr.write(
    `cogni-code の起動に失敗した: ${err instanceof Error ? err.message : String(err)}\n`
  )
  process.exit(1)
})
