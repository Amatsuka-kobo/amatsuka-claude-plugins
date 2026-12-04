import { fileURLToPath } from "node:url"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js"
import { Context, type RootsSource } from "./context.js"
import { createAsker, elicitThrough } from "./elicit.js"
import { registerTools } from "./register.js"
import { DEFAULT_TIMINGS } from "./timings.js"
import { INSTRUCTIONS } from "./tools.js"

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
    createAsker(elicitThrough(server.server))
  )

  registerTools(server, context, DEFAULT_TIMINGS)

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
