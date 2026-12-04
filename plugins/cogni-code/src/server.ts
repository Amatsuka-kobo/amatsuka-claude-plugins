import { fileURLToPath } from "node:url"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { Context, type RootsSource } from "./context.js"
import { createAsker } from "./elicit.js"
import { DEFAULT_TIMINGS } from "./timings.js"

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
  const server = new McpServer({ name: "cogni-code", version: "0.1.0-dev" })
  const context = new Context(
    rootsSource(server),
    process.env,
    DEFAULT_TIMINGS,
    // 入力は真偽値1つで、既定は偽にする。Enter の連打で承認にならない
    createAsker((message, timeoutMs) =>
      server.server.elicitInput(
        {
          message,
          requestedSchema: {
            type: "object",
            properties: {
              approve: {
                type: "boolean",
                title: "この言語サーバーの起動を承認する",
                default: false
              }
            },
            required: ["approve"]
          }
        },
        { timeout: timeoutMs }
      )
    )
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
